use super::*;
use crate::agent::projects::inspection;
use std::{
    collections::BTreeMap,
    env,
    ffi::OsStr,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
};

mod cleanup;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Batch {
    revision: String,
    pub(super) trees: [Tree; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    inventory: Option<cleanup::Inventory>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Tree {
    pub(super) directory: PathBuf,
    identity: String,
    files: BTreeMap<String, (String, String)>,
}

impl Batch {
    pub(super) fn create(scope: &Scope, work: &Work, paths: [Vec<String>; 2]) -> Option<Self> {
        let root = Path::new(&work.directory);
        let git = Git::installed(root)?;
        let required = paths
            .iter()
            .flatten()
            .map(String::as_str)
            .collect::<Vec<_>>();
        let revision = inspection::clean_revision(root, &required).ok()?;
        let storage = scope.storage.db.parent()?;
        let mut boundary = inspection::DirectoryBoundary::default();
        let base = boundary.local_path(storage).ok()?;
        if base.starts_with(root) {
            return None;
        }
        let parent = base.join("agent-project-worktrees");
        fs::create_dir_all(&parent).ok()?;
        boundary.hold(&parent).ok()?;
        let task = Uuid::parse_str(&work.id).ok()?;
        let directory = tempfile::Builder::new()
            .prefix(&format!("team-{task}-"))
            .tempdir_in(&parent)
            .ok()?
            .keep();
        // Never recursively remove a path after a failed or interrupted preparation.
        boundary.hold(&directory).ok()?;
        let seed = directory.join("snapshot");
        fs::create_dir(&seed).ok()?;
        let hooks = directory.join("hooks");
        fs::create_dir(&hooks).ok()?;
        let mut source = files::Workspace::open(root).ok()?;
        if source.identity != work.root_identity {
            return None;
        }
        let mut expected = BTreeMap::new();
        for path in paths.iter().flatten() {
            if expected.contains_key(path) {
                continue;
            }
            let (text, _) = source.file(path, false).ok()?.text().ok()?;
            let out = seed.join(path.replace('/', "\\"));
            fs::create_dir_all(out.parent()?).ok()?;
            fs::write(out, &text).ok()?;
            expected.insert(path.clone(), files::digest(text.as_bytes()));
        }
        git.run(&seed, &hooks, ["init", "--quiet", "--template="])?;
        let args = ["add", "--"]
            .into_iter()
            .map(OsStr::new)
            .chain(expected.keys().map(OsStr::new));
        git.run(&seed, &hooks, args)?;
        git.run(
            &seed,
            &hooks,
            [
                "commit",
                "--quiet",
                "--no-gpg-sign",
                "-m",
                "Aye project snapshot",
            ],
        )?;
        let trees = paths
            .into_iter()
            .enumerate()
            .map(|(index, paths)| {
                let name = format!("member-{}", index + 1);
                let relative = format!("../{name}");
                git.run(
                    &seed,
                    &hooks,
                    [
                        "worktree", "add", "--quiet", "--detach", "--", &relative, "HEAD",
                    ],
                )?;
                let path = directory.join(name);
                let root = inspection::directory(&path).ok()?;
                Tree::capture(root, paths, &expected)
            })
            .collect::<Option<Vec<_>>>()?
            .try_into()
            .ok()?;
        let inventory = cleanup::Inventory::capture(directory, &expected);
        let batch = Batch {
            revision,
            trees,
            inventory,
        };
        batch.check_clean(work).ok()?;
        Some(batch)
    }

    pub(super) fn integrated(&mut self, changed: &[Vec<String>; 2], edits: &[Edit]) {
        if self
            .inventory
            .as_mut()
            .is_some_and(|inventory| inventory.integrated(&self.trees, changed, edits).is_none())
        {
            self.inventory = None;
        }
    }

    pub(super) fn cleanup(&self, scope: &Scope, work: &Work) -> bool {
        let Some(parent) = scope
            .storage
            .db
            .parent()
            .and_then(|path| inspection::directory(path).ok())
        else {
            return false;
        };
        self.inventory.as_ref().is_some_and(|inventory| {
            inventory
                .remove(
                    &parent.join("agent-project-worktrees"),
                    &work.id,
                    Path::new(&work.directory),
                    &work.root_identity,
                )
                .is_some()
        })
    }

    pub(super) fn check_clean(&self, work: &Work) -> Result<()> {
        if inspection::clean_revision(Path::new(&work.directory), &[])
            .ok()
            .as_ref()
            != Some(&self.revision)
        {
            return Err(Failure::Conflict);
        }
        Ok(())
    }

    pub(super) fn check_head(&self, work: &Work) -> Result<()> {
        if inspection::revision(Path::new(&work.directory))
            .ok()
            .as_ref()
            != Some(&self.revision)
        {
            return Err(Failure::Conflict);
        }
        Ok(())
    }
}

impl Tree {
    pub(super) fn digest(&self, path: &str) -> Option<&str> {
        self.files.get(path).map(|(_, digest)| digest.as_str())
    }

    fn capture(
        directory: PathBuf,
        paths: Vec<String>,
        expected: &BTreeMap<String, String>,
    ) -> Option<Self> {
        let mut workspace = files::Workspace::open(&directory).ok()?;
        let files = paths
            .into_iter()
            .map(|path| {
                let mut file = workspace.file(&path, false).ok()?;
                let (text, _) = file.text().ok()?;
                let hash = files::digest(text.as_bytes());
                if expected.get(&path) != Some(&hash) {
                    return None;
                }
                Some((path, (file.identity, hash)))
            })
            .collect::<Option<_>>()?;
        Some(Self {
            directory,
            identity: workspace.identity,
            files,
        })
    }

    pub(super) fn workspace(&self) -> Result<files::Workspace> {
        let workspace = files::Workspace::open(&self.directory).map_err(|_| Failure::Conflict)?;
        if workspace.identity != self.identity {
            return Err(Failure::Conflict);
        }
        Ok(workspace)
    }

    pub(super) fn pin(&self, workspace: &mut files::Workspace) -> Result<Vec<files::ProjectFile>> {
        self.files
            .iter()
            .map(|(path, (id, hash))| {
                let mut file = workspace.file(path, false).map_err(|_| Failure::Conflict)?;
                if &file.identity != id || &files::digest(file.text()?.0.as_bytes()) != hash {
                    return Err(Failure::Conflict);
                }
                Ok(file)
            })
            .collect()
    }

    pub(super) fn stage(&self, edits: &mut [Edit]) -> Result<()> {
        let mut workspace = self.workspace()?;
        for edit in edits.iter() {
            self.verify_edit(edit)?;
        }
        let mut prepared = prepare_edits(&mut workspace, edits)?;
        write_edits(&mut workspace, edits, &mut prepared)
    }

    fn verify_edit(&self, edit: &Edit) -> Result<()> {
        let (id, hash) = self.files.get(&edit.path).ok_or(Failure::Boundary)?;
        if id != &edit.file_identity || hash != &edit.input_hash {
            return Err(Failure::Conflict);
        }
        Ok(())
    }

    pub(super) fn integration_edit(
        &self,
        edit: &Edit,
        workspace: &mut files::Workspace,
    ) -> Result<Edit> {
        self.verify_edit(edit)?;
        if files::inspect_receipt(&mut self.workspace()?, edit) != FileState::Applied {
            return Err(Failure::Conflict);
        }
        let mut original = workspace.file(&edit.path, false)?;
        if files::digest(original.text()?.0.as_bytes()) != edit.input_hash {
            return Err(Failure::Conflict);
        }
        Ok(Edit {
            path: edit.path.clone(),
            before: edit.before.clone(),
            after: edit.after.clone(),
            state: FileState::Pending,
            input_hash: edit.input_hash.clone(),
            output_hash: edit.output_hash.clone(),
            file_identity: original.identity,
            backup: None,
            recovery_text: None,
        })
    }

    pub(super) fn pin_outputs(
        &self,
        changed: &[String],
        edits: &[Edit],
    ) -> Result<Vec<files::ProjectFile>> {
        let mut workspace = self.workspace()?;
        self.files
            .iter()
            .map(|(path, (id, hash))| {
                let mut file = workspace.file(path, false).map_err(|_| Failure::Conflict)?;
                let expected = if changed.contains(path) {
                    &edits
                        .iter()
                        .find(|edit| edit.path == *path)
                        .ok_or(Failure::Stale)?
                        .output_hash
                } else {
                    hash
                };
                if &file.identity != id || &files::digest(file.text()?.0.as_bytes()) != expected {
                    return Err(Failure::Conflict);
                }
                Ok(file)
            })
            .collect()
    }
}

struct Git {
    binary: PathBuf,
    search: PathBuf,
}

impl Git {
    fn installed(project: &Path) -> Option<Self> {
        // Never search from the project or honor a relative PATH entry.
        for dir in env::split_paths(&env::var_os("PATH")?) {
            if !dir.is_absolute() || !dir.ends_with(Path::new("Git").join("cmd")) {
                continue;
            }
            let Ok(dir) = inspection::directory(&dir) else {
                continue;
            };
            let binary = dir.join("git.exe");
            let Ok(metadata) = fs::symlink_metadata(&binary) else {
                continue;
            };
            if metadata.is_file()
                && !crate::agent::projects::is_link(&metadata)
                && !binary.starts_with(project)
            {
                return Some(Self {
                    binary,
                    search: dir,
                });
            }
        }
        None
    }

    fn run(
        &self,
        cwd: &Path,
        hooks: &Path,
        args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    ) -> Option<()> {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let system = env::var_os("SystemRoot")?;
        let mut child = Command::new(&self.binary)
            .current_dir(cwd)
            .env_clear()
            .env("SystemRoot", system)
            .env("PATH", &self.search)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "NUL")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_ATTR_NOSYSTEM", "1")
            .args([
                "-c",
                "user.name=Aye",
                "-c",
                "user.email=aye@localhost",
                "-c",
                "core.autocrlf=false",
            ])
            .arg("-c")
            .arg(format!("core.hooksPath={}", visible_path(hooks)))
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .ok()?;
        let start = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(status)) => return status.success().then_some(()),
                Ok(None) if start.elapsed() < Duration::from_secs(4) => {
                    std::thread::sleep(Duration::from_millis(15));
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
            }
        }
    }
}

pub(super) fn visible_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    path.strip_prefix(r"\\?\").unwrap_or(&path).to_owned()
}
