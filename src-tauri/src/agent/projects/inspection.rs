use super::is_link;
use gix::{bstr::ByteSlice, sec::Trust, status::Item};
use serde::Serialize;
use std::{
    borrow::Cow,
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io,
    os::windows::fs::OpenOptionsExt,
    path::{Component, Path, PathBuf, Prefix},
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
    scan(path).unwrap_or_else(|reason| Snapshot::Unavailable { reason })
}

fn scan(path: &Path) -> Result<Snapshot, Reason> {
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
    let git = root.join(".git");
    match fs::symlink_metadata(&git) {
        Ok(meta) if meta.is_dir() && !is_link(&meta) => {}
        Ok(_) => return Err(Reason::Boundary),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(Reason::NotGit),
        Err(_) => return Err(Reason::ScanFailed),
    }
    boundary.check_tree(&root)?;

    // No external config, includes, credential helpers or command filters.
    let options = gix::open::Options::default()
        .permissions(gix::open::Permissions::isolated())
        .with_enforced_trust(Trust::Reduced)
        .filter_config_section(|metadata| metadata.trust == Trust::Full);
    let repo = gix::open_opts(&root, options).map_err(|_| Reason::ScanFailed)?;
    if repo
        .workdir()
        .and_then(|path| fs::canonicalize(path).ok())
        .as_ref()
        != Some(&root)
        || fs::canonicalize(repo.git_dir()).ok().as_ref() != Some(&git)
    {
        return Err(Reason::Boundary);
    }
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
