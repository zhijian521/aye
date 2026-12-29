use super::*;
use crate::agent::projects::is_link;
use std::{
    io::Read,
    os::windows::{ffi::OsStrExt, io::AsRawHandle},
    path::Component,
};
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::{ERROR_HANDLE_EOF, HANDLE},
        Storage::FileSystem::{
            FileDispositionInfoEx, FindClose, FindFirstStreamW, FindNextStreamW,
            FindStreamInfoStandard, SetFileInformationByHandle, DELETE,
            FILE_DISPOSITION_FLAG_DELETE, FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE,
            FILE_DISPOSITION_FLAG_POSIX_SEMANTICS, FILE_DISPOSITION_INFO_EX,
            FILE_DISPOSITION_INFO_EX_FLAGS, FILE_FLAG_BACKUP_SEMANTICS,
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_GENERIC_READ, FILE_SHARE_READ,
            WIN32_FIND_STREAM_DATA,
        },
    },
};

const MAX_ENTRIES: usize = 512;
const MAX_BYTES: usize = 1024 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Inventory {
    root: PathBuf,
    entries: BTreeMap<PathBuf, Entry>,
    applied: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Entry {
    identity: String,
    digest: Option<String>,
}

impl Inventory {
    pub(super) fn capture(root: PathBuf, copied: &BTreeMap<String, String>) -> Option<Self> {
        let opened = scan(&root, None)?;
        let mut copies = BTreeMap::new();
        for base in ["snapshot", "member-1", "member-2"] {
            for (path, digest) in copied {
                copies.insert(Path::new(base).join(path.replace('/', "\\")), digest);
            }
        }
        for (path, entry, _) in &opened {
            if let Some(digest) = &entry.digest {
                if let Some(expected) = copies.remove(path) {
                    if digest != expected {
                        return None;
                    }
                } else if !path.starts_with("snapshot/.git")
                    && path != Path::new("member-1/.git")
                    && path != Path::new("member-2/.git")
                {
                    return None;
                }
            }
        }
        if !copies.is_empty() {
            return None;
        }
        Some(Self {
            root,
            entries: opened
                .into_iter()
                .map(|(path, entry, _)| (path, entry))
                .collect(),
            applied: BTreeMap::new(),
        })
    }

    pub(super) fn integrated(
        &mut self,
        trees: &[Tree; 2],
        changes: &[Vec<String>; 2],
        edits: &[Edit],
    ) -> Option<()> {
        for (tree, changed) in trees.iter().zip(changes) {
            for path in changed {
                let expected = edits.iter().find(|edit| &edit.path == path)?;
                if expected.state != FileState::Applied {
                    return None;
                }
                let relative = tree.directory.strip_prefix(&self.root).ok()?;
                let entry = self
                    .entries
                    .get_mut(&relative.join(path.replace('/', "\\")))?;
                entry.digest = Some(expected.output_hash.clone());
                self.applied
                    .insert(path.clone(), expected.output_hash.clone());
            }
        }
        Some(())
    }

    pub(super) fn remove(
        &self,
        parent: &Path,
        work_id: &str,
        project: &Path,
        identity: &str,
    ) -> Option<()> {
        if self.root.parent()? != parent
            || !self
                .root
                .file_name()?
                .to_str()?
                .starts_with(&format!("team-{work_id}-"))
            || self.root.starts_with(project)
            || project.starts_with(&self.root)
        {
            return None;
        }
        let mut boundary = inspection::DirectoryBoundary::default();
        if boundary.local_path(parent).ok()? != parent {
            return None;
        }
        let mut workspace = files::Workspace::open(project).ok()?;
        if workspace.identity != identity {
            return None;
        }
        let mut originals = Vec::new();
        for (path, digest) in &self.applied {
            let mut file = workspace.file(path, false).ok()?;
            if &files::digest(file.bytes(MAX_BYTES).ok()?.as_slice()) != digest {
                return None;
            }
            originals.push(file);
        }
        self.remove_verified()?;
        drop(originals);
        Some(())
    }

    fn remove_verified(&self) -> Option<()> {
        let opened = scan(&self.root, Some(&self.entries))?;
        if opened.len() != self.entries.len() {
            return None;
        }
        // All entries are pinned before deletion. Delete children before parents. A new
        // entry is never opened for deletion, and Windows refuses to delete a nonempty directory.
        for (path, _, file) in opened {
            let absolute = if path.as_os_str().is_empty() {
                self.root.clone()
            } else {
                self.root.join(path)
            };
            if !has_only_default_stream(&absolute) {
                return None;
            }
            let info = FILE_DISPOSITION_INFO_EX {
                Flags: FILE_DISPOSITION_INFO_EX_FLAGS(
                    FILE_DISPOSITION_FLAG_DELETE.0
                        | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS.0
                        | FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE.0,
                ),
            };
            unsafe {
                SetFileInformationByHandle(
                    HANDLE(file.as_raw_handle()),
                    FileDispositionInfoEx,
                    std::ptr::from_ref(&info).cast(),
                    std::mem::size_of_val(&info) as u32,
                )
            }
            .ok()?;
        }
        Some(())
    }
}

type Opened = (PathBuf, Entry, File);

fn scan(root: &Path, expected: Option<&BTreeMap<PathBuf, Entry>>) -> Option<Vec<Opened>> {
    fn visit(
        root: &Path,
        rel: &Path,
        expected: Option<&BTreeMap<PathBuf, Entry>>,
        out: &mut Vec<Opened>,
    ) -> Option<()> {
        if out.len() >= MAX_ENTRIES || rel.components().count() > 32 {
            return None;
        }
        let prior = match expected {
            Some(entries) => Some(entries.get(rel)?),
            None => None,
        };
        let path = if rel.as_os_str().is_empty() {
            root.to_owned()
        } else {
            root.join(rel)
        };
        let file = OpenOptions::new()
            .access_mode(FILE_GENERIC_READ.0 | if prior.is_some() { DELETE.0 } else { 0 })
            .share_mode(FILE_SHARE_READ.0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(&path)
            .ok()?;
        let metadata = file.metadata().ok()?;
        let info = files::information(&file).ok()?;
        let identity = files::identity(info);
        if is_link(&metadata)
            || prior.is_some_and(|entry| {
                entry.identity != identity || entry.digest.is_none() != metadata.is_dir()
            })
            || files::opened_path(&file).ok()?.as_path() != path
            || !has_only_default_stream(&path)
        {
            return None;
        }
        let digest = if metadata.is_dir() {
            for child in fs::read_dir(&path).ok()? {
                let name = child.ok()?.file_name();
                if !matches!(
                    Path::new(&name).components().next(),
                    Some(Component::Normal(_))
                ) || Path::new(&name).components().count() != 1
                {
                    return None;
                }
                visit(root, &rel.join(name), expected, out)?;
            }
            None
        } else if metadata.is_file() && info.nNumberOfLinks == 1 {
            let mut bytes = Vec::new();
            (&file)
                .take((MAX_BYTES + 1) as u64)
                .read_to_end(&mut bytes)
                .ok()?;
            if bytes.len() > MAX_BYTES {
                return None;
            }
            Some(files::digest(&bytes))
        } else {
            return None;
        };
        if out.len() >= MAX_ENTRIES || prior.is_some_and(|entry| entry.digest != digest) {
            return None;
        }
        out.push((rel.to_owned(), Entry { identity, digest }, file));
        Some(())
    }

    let mut opened = Vec::new();
    visit(root, Path::new(""), expected, &mut opened)?;
    Some(opened)
}

fn has_only_default_stream(path: &Path) -> bool {
    let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut data = WIN32_FIND_STREAM_DATA::default();
    let ptr = std::ptr::from_mut(&mut data).cast();
    let handle =
        match unsafe { FindFirstStreamW(PCWSTR(path.as_ptr()), FindStreamInfoStandard, ptr, None) }
        {
            Ok(handle) => handle,
            Err(error) => return error.code() == ERROR_HANDLE_EOF.to_hresult(),
        };
    let default = "::$DATA"
        .encode_utf16()
        .chain([0])
        .eq(data.cStreamName.iter().copied().take(8));
    let no_other = matches!(unsafe { FindNextStreamW(handle, ptr) }, Err(error) if error.code() == ERROR_HANDLE_EOF.to_hresult());
    let _ = unsafe { FindClose(handle) };
    default && no_other
}
