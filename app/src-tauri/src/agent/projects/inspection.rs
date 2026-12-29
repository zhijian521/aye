use super::is_link;
use gix::{bstr::ByteSlice, sec::Trust, status::Item};
use serde::Serialize;
use std::{
    borrow::Cow,
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io,
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::{Component, Path, PathBuf, Prefix},
};
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
        Storage::FileSystem::{
            FindCloseChangeNotification, FindFirstChangeNotificationW,
            FILE_NOTIFY_CHANGE_ATTRIBUTES, FILE_NOTIFY_CHANGE_DIR_NAME,
            FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_SIZE,
        },
        System::Threading::WaitForSingleObject,
    },
};

const MAX_CHANGES: usize = 200;
const MAX_SCAN_ENTRIES: usize = 100_000;

#[derive(Default)]
pub(super) struct DirectoryBoundary {
    directories: Vec<File>,
}

impl DirectoryBoundary {
    pub(super) fn hold(&mut self, path: &Path) -> io::Result<&File> {
        const FILE_SHARE_READ_WRITE: u32 = 0x0003;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
        // Check the opened directory itself and hold it without FILE_SHARE_DELETE.
        let handle = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(path)?;
        let metadata = handle.metadata()?;
        if !metadata.is_dir() || is_link(&metadata) {
            return Err(invalid_directory());
        }
        self.directories.push(handle);
        self.directories.last().ok_or_else(invalid_directory)
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Snapshot {
    Unavailable {
        reason: Reason,
    },
    Changes {
        branch: Option<String>,
        changes: Vec<Change>,
        truncated: bool,
    },
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Missing,
    NotGit,
    Boundary,
    ScanFailed,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    path: String,
    staged: bool,
    working: bool,
    untracked: bool,
}

pub(super) fn directory(path: &Path) -> io::Result<PathBuf> {
    DirectoryBoundary::default().local_path(path)
}

fn invalid_directory() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, "local directory required")
}

fn is_drive_path(path: &Path) -> bool {
    path.is_absolute()
        && matches!(path.components().next(), Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
}

impl DirectoryBoundary {
    pub(super) fn local_path(&mut self, path: &Path) -> io::Result<PathBuf> {
        if !is_drive_path(path)
            || path.parent().is_none()
            || path
                .components()
                .any(|component| component == Component::ParentDir)
        {
            return Err(invalid_directory());
        }
        let ancestors: Vec<_> = path.ancestors().filter(|item| item.has_root()).collect();
        for item in ancestors.into_iter().rev() {
            self.hold(item)?;
        }
        let root = fs::canonicalize(path)?;
        is_drive_path(&root)
            .then_some(root)
            .ok_or_else(invalid_directory)
    }

    pub(super) fn root_handle(&self) -> io::Result<&File> {
        self.directories.last().ok_or_else(invalid_directory)
    }
}

pub(super) fn inspect(path: &Path) -> Snapshot {
    scan(path, git_status).unwrap_or_else(|reason| Snapshot::Unavailable { reason })
}

// A change notification is closed with FindCloseChangeNotification, not CloseHandle.
struct ScanWatch(HANDLE);

impl ScanWatch {
    fn start(root: &Path) -> Result<Self, Reason> {
        let path: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
        let filter = FILE_NOTIFY_CHANGE_FILE_NAME
            | FILE_NOTIFY_CHANGE_DIR_NAME
            | FILE_NOTIFY_CHANGE_ATTRIBUTES
            | FILE_NOTIFY_CHANGE_SIZE
            | FILE_NOTIFY_CHANGE_LAST_WRITE;
        // SAFETY: path is a live, nul-terminated canonical Windows path.
        unsafe { FindFirstChangeNotificationW(PCWSTR(path.as_ptr()), true, filter) }
            .map(Self)
            .map_err(|_| Reason::ScanFailed)
    }

    fn changed(&self) -> Result<bool, Reason> {
        // SAFETY: the live watch owns its handle for the duration of this poll.
        match unsafe { WaitForSingleObject(self.0, 0) } {
            WAIT_TIMEOUT => Ok(false),
            WAIT_OBJECT_0 => Ok(true),
            _ => Err(Reason::ScanFailed),
        }
    }
}

impl Drop for ScanWatch {
    fn drop(&mut self) {
        // SAFETY: this is the only owner of a successful notification handle.
        let _ = unsafe { FindCloseChangeNotification(self.0) };
    }
}

fn scan<T>(path: &Path, mut status: impl FnMut(&Path) -> Result<T, Reason>) -> Result<T, Reason> {
    let mut boundary = DirectoryBoundary::default();
    let root = boundary
        .local_path(path)
        .map_err(|error| match error.kind() {
            io::ErrorKind::NotFound => Reason::Missing,
            _ => Reason::Boundary,
        })?;
    // Revalidate the persisted path every time. A .git pointer may lead outside the selection.
    if root != path {
        return Err(Reason::Boundary);
    }
    // A checkout may change the index, branch and worktree between enumeration
    // and status. Never combine them, and never spin on a busy build directory.
    for _ in 0..2 {
        let watch = ScanWatch::start(&root)?;
        let mut tree = DirectoryBoundary::default();
        let git = root.join(".git");
        match fs::symlink_metadata(&git) {
            Ok(meta) if meta.is_dir() && !is_link(&meta) => {}
            Ok(_) => return Err(Reason::Boundary),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(Reason::NotGit),
            Err(_) => return Err(Reason::ScanFailed),
        }
        let result = tree.check_tree(&root).and_then(|()| {
            if watch.changed()? {
                return Err(Reason::ScanFailed);
            }
            status(&root)
        });
        if !watch.changed()? {
            return result;
        }
    }
    Err(Reason::ScanFailed)
}

fn repository(root: &Path) -> Result<gix::Repository, Reason> {
    let git = root.join(".git");
    // No external config, includes, credential helpers or command filters.
    let options = gix::open::Options::default()
        .permissions(gix::open::Permissions::isolated())
        // The boundary already excludes links. Without this in-memory override
        // gix probes symlink support by creating files in the user's worktree.
        .config_overrides(["core.symlinks=false"])
        .with_enforced_trust(Trust::Reduced)
        .filter_config_section(|metadata| metadata.trust == Trust::Full);
    let repo = gix::open_opts(root, options).map_err(|_| Reason::ScanFailed)?;
    if repo
        .workdir()
        .and_then(|path| fs::canonicalize(path).ok())
        .as_deref()
        != Some(root)
        || fs::canonicalize(repo.git_dir()).ok().as_ref() != Some(&git)
    {
        return Err(Reason::Boundary);
    }
    Ok(repo)
}

pub(super) fn clean_revision(path: &Path, required: &[&str]) -> Result<String, Reason> {
    scan(path, |root| {
        let repo = repository(root)?;
        if repo.state().is_some() {
            return Err(Reason::Boundary);
        }
        let head = repo.head_commit().map_err(|_| Reason::ScanFailed)?;
        if !required.is_empty() {
            let tree = head.tree().map_err(|_| Reason::ScanFailed)?;
            for path in required {
                let entry = tree
                    .lookup_entry_by_path(path)
                    .map_err(|_| Reason::ScanFailed)?
                    .ok_or(Reason::Boundary)?;
                if !matches!(
                    entry.mode().kind(),
                    gix::object::tree::EntryKind::Blob
                        | gix::object::tree::EntryKind::BlobExecutable
                ) {
                    return Err(Reason::Boundary);
                }
            }
        }
        let index = repo.index().map_err(|_| Reason::ScanFailed)?;
        // Status can intentionally skip these entries. They are unsuitable for
        // deciding whether a project is safe to integrate.
        if index.entries().iter().any(|entry| {
            entry.flags.intersects(
                gix::index::entry::Flags::SKIP_WORKTREE | gix::index::entry::Flags::ASSUME_VALID,
            )
        }) {
            return Err(Reason::Boundary);
        }
        match status(&repo)? {
            Snapshot::Changes {
                changes,
                truncated: false,
                ..
            } if changes.is_empty() => Ok(head.id.to_string()),
            _ => Err(Reason::ScanFailed),
        }
    })
}

pub(super) fn revision(path: &Path) -> Result<String, Reason> {
    scan(path, |root| {
        let repo = repository(root)?;
        if repo.state().is_some() {
            return Err(Reason::Boundary);
        }
        let head = repo.head_commit().map_err(|_| Reason::ScanFailed)?;
        Ok(head.id.to_string())
    })
}

fn git_status(root: &Path) -> Result<Snapshot, Reason> {
    status(&repository(root)?)
}

fn status(repo: &gix::Repository) -> Result<Snapshot, Reason> {
    let status = repo
        .status(gix::progress::Discard)
        .map_err(|_| Reason::ScanFailed)?
        .index_worktree_submodules(None)
        .untracked_files(gix::status::UntrackedFiles::Collapsed)
        .into_iter(None)
        .map_err(|_| Reason::ScanFailed)?;
    let mut changes = BTreeMap::<String, Change>::new();
    let mut truncated = false;
    for item in status {
        let item = item.map_err(|_| Reason::ScanFailed)?;
        let path = item.location().to_str_lossy();
        if !changes.contains_key(path.as_ref()) && changes.len() == MAX_CHANGES {
            truncated = true;
            continue;
        }
        let change = changes.entry(Cow::into_owned(path)).or_default();
        match item {
            Item::TreeIndex(_) => change.staged = true,
            Item::IndexWorktree(gix::status::index_worktree::Item::DirectoryContents {
                ..
            }) => {
                change.untracked = true;
            }
            Item::IndexWorktree(_) => change.working = true,
        }
    }
    let branch = repo
        .head_name()
        .ok()
        .flatten()
        .map(|name| name.shorten().to_str_lossy().into_owned());
    Ok(Snapshot::Changes {
        branch,
        changes: changes
            .into_iter()
            .map(|(path, flags)| Change { path, ..flags })
            .collect(),
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::projects::tests::git;

    #[test]
    fn concurrent_checkout_discards_stale_branch_and_worktree() {
        let temp = tempfile::tempdir().unwrap();
        let root = directory(temp.path()).unwrap();
        git(&root, &["init", "-q", "-b", "before"]);
        // Establish a stable baseline after Git's own initialization writes.
        let initial = serde_json::to_value(inspect(&root)).unwrap();
        assert_eq!(initial["branch"], "before");
        assert_eq!(initial["changes"].as_array().unwrap().len(), 0);
        let mut reads = 0;
        let snapshot = scan(&root, |path| {
            let result = git_status(path)?;
            reads += 1;
            if reads == 1 {
                fs::write(path.join(".git/HEAD"), "ref: refs/heads/after\n").unwrap();
                fs::write(path.join("after.txt"), "new").unwrap();
            }
            Ok(result)
        })
        .unwrap();
        assert_eq!(reads, 2);
        let result = serde_json::to_value(snapshot).unwrap();
        assert_eq!(result["branch"], "after");
        assert_eq!(result["changes"][0]["path"], "after.txt");
    }

    #[test]
    fn repeated_updates_in_either_tree_return_unavailable_and_release_handles() {
        let temp = tempfile::tempdir().unwrap();
        let root = directory(temp.path()).unwrap();
        git(&root, &["init", "-q"]);
        fs::create_dir(root.join("src")).unwrap();
        assert!(matches!(inspect(&root), Snapshot::Changes { .. }));
        for file in [".git/HEAD", "src/task.txt"] {
            let mut reads = 0;
            let result = scan(&root, |path| {
                let snapshot = git_status(path)?;
                reads += 1;
                fs::write(path.join(file), format!("ref: refs/heads/branch-{reads}\n")).unwrap();
                Ok(snapshot)
            });
            assert_eq!(result.unwrap_err(), Reason::ScanFailed);
            assert_eq!(reads, 2);
        }
        fs::rename(root.join("src"), root.join("renamed")).unwrap();
        assert!(matches!(inspect(&root), Snapshot::Changes { .. }));
    }
}

impl DirectoryBoundary {
    pub(super) fn check_tree(&mut self, root: &Path) -> Result<(), Reason> {
        let git = root.join(".git");
        let mut pending = vec![root.to_owned()];
        let mut entries_seen = 0;
        while let Some(directory) = pending.pop() {
            for entry in fs::read_dir(&directory).map_err(|_| Reason::ScanFailed)? {
                let entry = entry.map_err(|_| Reason::ScanFailed)?;
                entries_seen += 1;
                if entries_seen > MAX_SCAN_ENTRIES {
                    return Err(Reason::ScanFailed);
                }
                let path = entry.path();
                let metadata = fs::symlink_metadata(&path).map_err(|_| Reason::ScanFailed)?;
                let git_marker = entry.file_name().eq_ignore_ascii_case(".git");
                let git_metadata = path.strip_prefix(&git).ok();
                let redirect = git_metadata.is_some_and(|relative| {
                    let mut parts = relative.components().map(|part| part.as_os_str());
                    match (parts.next(), parts.next(), parts.next(), parts.next()) {
                        (Some(name), None, None, None) => name.eq_ignore_ascii_case("commondir"),
                        (Some(objects), Some(info), Some(name), None) => {
                            objects.eq_ignore_ascii_case("objects")
                                && info.eq_ignore_ascii_case("info")
                                && (name.eq_ignore_ascii_case("alternates")
                                    || name.eq_ignore_ascii_case("http-alternates"))
                        }
                        _ => false,
                    }
                });
                if is_link(&metadata) || (git_marker && directory != root) || redirect {
                    return Err(Reason::Boundary);
                }
                if metadata.is_dir() {
                    // Acquire the handle before enumerating children.
                    self.hold(&path).map_err(|_| Reason::Boundary)?;
                    pending.push(if git_marker { git.clone() } else { path });
                }
            }
        }
        Ok(())
    }
}
