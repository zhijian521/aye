//! Isolated Windows WebView acceptance build. No production configuration selects this path.
use super::{
    projects,
    provider::{self, store, ChatTarget, Draft},
};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
};
use tauri::{App, Context, Manager, Wry};
use uuid::Uuid;

const PROVIDER: &str = "e363b95b-d777-4b2e-b961-e4a6ced60423";
const MODEL: &str = "aye-acceptance";

pub(crate) struct Fixture {
    pub(super) candidate: Option<PathBuf>,
    base_url: String,
    project: PathBuf,
}

impl Fixture {
    pub(super) fn accepts(&self, target: &ChatTarget) -> bool {
        target.storage.owner == "guest"
            && target.binding.account.is_none()
            && target.binding.provider_id == PROVIDER
            && target.binding.profile.model == MODEL
            && target.binding.profile.base_url == self.base_url
    }

    pub(super) fn accepts_project(&self, path: &Path) -> bool {
        fs::canonicalize(path).is_ok_and(|path| path == self.project)
    }
}

pub(crate) fn configure(mut context: Context<Wry>) -> Context<Wry> {
    let id = env::var("AYE_DESKTOP_RUN")
        .ok()
        .and_then(|value| Uuid::parse_str(&value).ok())
        .expect("Set AYE_DESKTOP_RUN to a dedicated acceptance UUID");
    let config = context.config_mut();
    config.identifier = format!("com.zhijian.workbench.acceptance.{}", id.simple());
    for window in &mut config.app.windows {
        window.title = "Aye · OpenCode acceptance".into();
    }
    context
}

pub(crate) fn prepare(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let candidate = match env::var("AYE_DESKTOP_ENGINE").as_deref() {
        Ok("server") => Some(PathBuf::from(
            env::var_os("AYE_P0_EXE").ok_or("Set AYE_P0_EXE to the signed candidate")?,
        )),
        Ok("managed") => None,
        _ => return Err("Set AYE_DESKTOP_ENGINE to managed or server".into()),
    };
    let port = env::var("AYE_DESKTOP_MODEL_PORT")?.parse::<u16>()?;
    if port == 0 {
        return Err("The fixture provider requires a nonzero port".into());
    }
    let base_url = format!("http://127.0.0.1:{port}/v1");
    let storage = provider::agent_storage(app.handle(), None).map_err(native)?;
    let mut db = store::open(&storage.db).map_err(native)?;
    let project = storage.db.with_file_name("fixture-project");
    fs::create_dir_all(&project)?;
    let sample = project.join("README.md");
    if !sample.try_exists()? {
        fs::write(&sample, "# Acceptance project\n\nFixture value: ORIGINAL\n")?;
    }
    match store::load(&db, "guest").map_err(native)? {
        Some(provider) => {
            if provider.id != PROVIDER || provider.draft.base_url != base_url {
                return Err("Fixture provider differs from the stored provider".into());
            }
        }
        None => {
            let draft: Draft = serde_json::from_value(serde_json::json!({
                "name": "Desktop fixture", "alias": "Fixture", "model": MODEL, "baseUrl": base_url
            }))?;
            let provider =
                store::Provider::bind("guest", PROVIDER.into(), draft, "desktop-fixture-key")
                    .map_err(native)?;
            store::save(
                &mut db,
                "guest",
                provider,
                None,
                Some(&store::TestResult::now(Some(1)).map_err(native)?),
            )
            .map_err(native)?;
        }
    }
    projects::remember_fixture(&projects::open(&storage.db).map_err(native)?, &project)
        .map_err(native)?;
    app.manage(Fixture {
        candidate,
        base_url,
        project: fs::canonicalize(&project)?,
    });
    Ok(())
}

fn native(error: impl std::fmt::Debug) -> io::Error {
    io::Error::other(format!("{error:?}"))
}
