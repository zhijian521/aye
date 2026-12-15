use super::{Edit, Failure, FileState};
use crate::agent::projects::{inspection::DirectoryBoundary, is_link};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    ffi::OsString,
    fs::{File, OpenOptions},
    io::{Read, Seek, Write},
    os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
};
use windows::Win32::{
    Foundation::HANDLE,
    Storage::FileSystem::{
        GetFileInformationByHandle, GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION,
        FILE_NAME_NORMALIZED,
    },
};

const MAX_FILE: usize = 32 * 1024;
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const FILE_SHARE_READ: u32 = 1;

pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn information(file: &File) -> Result<BY_HANDLE_FILE_INFORMATION, Failure> {
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut information) }
        .map_err(|_| Failure::Boundary)?;
    Ok(information)
}

fn identity(info: BY_HANDLE_FILE_INFORMATION) -> String {
    format!(
        "{}:{}:{}",
        info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
    )
}

fn opened_path(file: &File) -> Result<PathBuf, Failure> {
    let mut buffer = vec![0; 1024];
    let len = unsafe {
        GetFinalPathNameByHandleW(
            HANDLE(file.as_raw_handle()),
            &mut buffer,
            FILE_NAME_NORMALIZED,
        )
    } as usize;
    if len == 0 || len >= buffer.len() {
        return Err(Failure::Boundary);
    }
    Ok(OsString::from_wide(&buffer[..len]).into())
}

fn check_path(file: &File, root: &Path, expected: &Path) -> Result<(), Failure> {
    let actual = opened_path(file)?;
    let relative = actual.strip_prefix(root).map_err(|_| Failure::Boundary)?;
    if actual != expected
        || !relative
            .iter()
            .all(|part| part.to_str().is_some_and(valid_component))
    {
        return Err(Failure::Boundary);
    }
    Ok(())
}

pub(super) fn paths(input: Vec<String>) -> Result<Vec<String>, Failure> {
    if input.is_empty() || input.len() > 8 {
        return Err(Failure::InvalidInput);
    }
    let mut seen = HashSet::new();
    input
        .into_iter()
        .map(|path| {
            let path = path.trim().replace('\\', "/");
            if path.len() > 240
                || !path.split('/').all(valid_component)
                || !seen.insert(path.to_lowercase())
            {
                return Err(Failure::InvalidInput);
            }
            Ok(path)
        })
        .collect()
}

fn valid_component(part: &str) -> bool {
    let lower = part.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or_default();
    !part.is_empty()
        && !part.starts_with('.')
        && !part.ends_with([' ', '.'])
        && !part
            .chars()
            .any(|c| c.is_control() || "<>:\"|?*".contains(c))
        && !matches!(stem, "con" | "prn" | "aux" | "nul")
        && !stem.starts_with("com")
        && !stem.starts_with("lpt")
        && !matches!(
            lower.as_str(),
            "credentials" | "secrets" | "id_rsa" | "id_ed25519"
        )
        && ![".key", ".pem", ".pfx", ".p12"]
            .iter()
            .any(|ext| lower.ends_with(ext))
}

pub(super) struct Workspace {
    root: PathBuf,
    boundary: DirectoryBoundary,
    pub identity: String,
}

impl Workspace {
    pub fn open(root: &Path) -> Result<Self, Failure> {
        let mut boundary = DirectoryBoundary::default();
        let canonical = boundary.local_path(root).map_err(|_| Failure::Boundary)?;
        if canonical != root {
            return Err(Failure::Boundary);
        }
        let handle = boundary.root_handle().map_err(|_| Failure::Boundary)?;
        if opened_path(handle)? != canonical {
            return Err(Failure::Boundary);
        }
        let identity = identity(information(handle)?);
        Ok(Self {
            root: canonical,
            boundary,
            identity,
        })
    }

    pub fn file(&mut self, path: &str, writing: bool) -> Result<ProjectFile, Failure> {
        let path = paths(vec![path.to_owned()])?
            .pop()
            .ok_or(Failure::InvalidInput)?;
        let mut parts = path.split('/').peekable();
        let mut absolute = self.root.clone();
        while let Some(part) = parts.next() {
            absolute.push(part);
            if parts.peek().is_some() {
                let handle = self
                    .boundary
                    .hold(&absolute)
                    .map_err(|_| Failure::Boundary)?;
                check_path(handle, &self.root, &absolute)?;
            }
        }
        let handle = OpenOptions::new()
            .read(true)
            .write(writing)
            .share_mode(if writing { 0 } else { FILE_SHARE_READ })
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&absolute)
            .map_err(|_| Failure::FileUnavailable)?;
        check_path(&handle, &self.root, &absolute)?;
        let metadata = handle.metadata().map_err(|_| Failure::FileUnavailable)?;
        let info = information(&handle)?;
        if !metadata.is_file() || is_link(&metadata) || info.nNumberOfLinks != 1 {
            return Err(Failure::Boundary);
        }
        Ok(ProjectFile {
            handle,
            identity: identity(info),
        })
    }
}

pub(super) struct ProjectFile {
    handle: File,
    pub identity: String,
}

impl ProjectFile {
    pub fn bytes(&mut self, limit: usize) -> Result<Vec<u8>, Failure> {
        let mut bytes = Vec::new();
        self.handle.rewind().map_err(|_| Failure::FileUnavailable)?;
        (&mut self.handle)
            .take((limit + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::FileUnavailable)?;
        if bytes.len() > limit {
            return Err(Failure::FileUnavailable);
        }
        Ok(bytes)
    }

    pub fn text(&mut self) -> Result<(String, bool), Failure> {
        let bytes = self.bytes(MAX_FILE)?;
        if bytes.contains(&0) {
            return Err(Failure::FileUnavailable);
        }
        let raw = String::from_utf8(bytes).map_err(|_| Failure::FileUnavailable)?;
        let crlf = raw.contains("\r\n") && !raw.replace("\r\n", "").contains('\n');
        Ok((raw, crlf))
    }

    pub fn write(&mut self, updated: &str) -> Result<(), Failure> {
        self.handle.rewind().map_err(|_| Failure::FileUnavailable)?;
        self.handle
            .write_all(updated.as_bytes())
            .map_err(|_| Failure::WriteFailed)?;
        self.handle
            .set_len(updated.len() as u64)
            .map_err(|_| Failure::WriteFailed)?;
        self.handle.sync_all().map_err(|_| Failure::WriteFailed)
    }
}

pub(super) fn materialize(raw: &str, edit: &Edit, crlf: bool) -> Result<String, Failure> {
    let before = line_endings(&edit.before, crlf);
    let after = line_endings(&edit.after, crlf);
    if before.is_empty()
        || before == after
        || raw.match_indices(&before).count() != 1
        || raw.len() - before.len() + after.len() > MAX_FILE
        || after.contains('\0')
    {
        return Err(Failure::Conflict);
    }
    Ok(raw.replacen(&before, &after, 1))
}

pub(super) fn line_endings(text: &str, crlf: bool) -> String {
    if crlf {
        text.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        text.to_owned()
    }
}

pub(super) fn inspect_receipt(workspace: &mut Workspace, edit: &Edit) -> FileState {
    let Ok(mut file) = workspace.file(&edit.path, false) else {
        return FileState::Unavailable;
    };
    let Ok((text, _)) = file.text() else {
        return FileState::Unavailable;
    };
    if file.identity != edit.file_identity {
        return FileState::Changed;
    }
    let hash = digest(text.as_bytes());
    if hash == edit.output_hash {
        FileState::Applied
    } else if hash == edit.input_hash {
        FileState::Original
    } else {
        FileState::Changed
    }
}
