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
const TEAM_MODEL: &str = "aye-acceptance-lead";
const ACCOUNT_ID: &str = "desktop-primary";

pub(crate) struct Fixture {
    pub(super) candidate: Option<PathBuf>,
    base_url: String,
    project: PathBuf,
    account: provider::Account,
}

impl Fixture {
    pub(super) fn accepts(&self, target: &ChatTarget) -> bool {
        let owner_allowed = match &target.binding.account {
            None => target.storage.owner == "guest",
            Some((account, _)) => account == &self.account,
        };
        owner_allowed
            && target.binding.provider_id == PROVIDER
            && matches!(target.binding.profile.model.as_str(), MODEL | TEAM_MODEL)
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
    let account_port = env::var("AYE_DESKTOP_ACCOUNT_PORT")?.parse::<u16>()?;
    if account_port == 0 {
        return Err("The fixture account service requires a nonzero port".into());
    }
    let account: provider::Account = serde_json::from_value(serde_json::json!({
        "origin": format!("http://127.0.0.1:{account_port}"),
        "userId": ACCOUNT_ID,
    }))?;
    let storage = provider::agent_storage(app.handle(), None).map_err(native)?;
    let mut db = store::open(&storage.db).map_err(native)?;
    let project = storage.db.with_file_name("fixture-project");
    fs::create_dir_all(&project)?;
    let sample = project.join("README.md");
    if !sample.try_exists()? {
        fs::write(&sample, "# Acceptance project\n\nFixture value: ORIGINAL\n")?;
    }
    let primary = provider::agent_storage(app.handle(), Some(&account)).map_err(native)?;
    let project_db = projects::open(&storage.db).map_err(native)?;
    for owner in [&storage.owner, &primary.owner] {
        match store::load(&db, owner).map_err(native)? {
            Some(provider) => {
                if provider.id != PROVIDER || provider.draft.base_url != base_url {
                    return Err("Fixture provider differs from the stored provider".into());
                }
            }
            None => {
                let draft: Draft = serde_json::from_value(serde_json::json!({
                    "name": "Desktop fixture", "alias": "Fixture", "model": MODEL, "models": [MODEL, TEAM_MODEL], "baseUrl": base_url
                }))?;
                let provider =
                    store::Provider::bind(owner, PROVIDER.into(), draft, "desktop-fixture-key")
                        .map_err(native)?;
                store::save(
                    &mut db,
                    owner,
                    provider,
                    None,
                    Some(&store::TestResult::now(Some(1)).map_err(native)?),
                )
                .map_err(native)?;
            }
        }
        projects::remember_fixture(&project_db, owner, &project).map_err(native)?;
    }
    app.manage(Fixture {
        candidate,
        base_url,
        project: fs::canonicalize(&project)?,
        account,
    });
    Ok(())
}

fn native(error: impl std::fmt::Debug) -> io::Error {
    io::Error::other(format!("{error:?}"))
}
