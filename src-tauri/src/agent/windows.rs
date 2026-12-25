use super::EngineError;
use ::windows::{
    core::{w, HSTRING, PCWSTR, PWSTR},
    Management::Deployment::{PackageManager, PackageTypes},
    Win32::{
        Foundation::{HANDLE, HWND},
        Security::{
            Cryptography::{CertGetNameStringW, CERT_NAME_SIMPLE_DISPLAY_TYPE},
            WinTrust::{
                WTHelperGetProvCertFromChain, WTHelperGetProvSignerFromChain,
                WTHelperProvDataFromStateData, WinVerifyTrustEx, WINTRUST_ACTION_GENERIC_VERIFY_V2,
                WINTRUST_DATA, WINTRUST_DATA_0, WINTRUST_FILE_INFO, WTD_CACHE_ONLY_URL_RETRIEVAL,
                WTD_CHOICE_FILE, WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY, WTD_UI_NONE,
            },
        },
        System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        UI::Controls::Dialogs::{
            CommDlgExtendedError, GetOpenFileNameW, OFN_DONTADDTORECENT, OFN_EXPLORER,
            OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST, OPENFILENAMEW,
        },
    },
};
use std::{
    env,
    ffi::{OsStr, OsString},
    fs::{File, OpenOptions},
    mem::size_of,
    os::windows::{
        ffi::OsStringExt,
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Component, Path, PathBuf, Prefix},
};

// 自检和纯文本对话各限一个进程。禁止启动子进程，超时或 Aye 退出时由系统收尾。
pub(super) fn start_probe(
    cmd: &mut tokio::process::Command,
) -> Result<(tokio::process::Child, OwnedHandle), EngineError> {
    start_job(cmd, 1)
}

// Only an explicitly selected native development turn needs a shell and its children.
pub(super) fn start_development(
    cmd: &mut tokio::process::Command,
) -> Result<(tokio::process::Child, OwnedHandle), EngineError> {
    start_job(cmd, 64)
}

fn start_job(
    cmd: &mut tokio::process::Command,
    processes: u32,
) -> Result<(tokio::process::Child, OwnedHandle), EngineError> {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    limits.BasicLimitInformation.ActiveProcessLimit = processes;
    // 匿名 Job 由当前调用独占。子进程句柄只借用到加入 Job 为止。
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null()).map_err(|_| EngineError::LaunchFailed)?;
        let owner = OwnedHandle::from_raw_handle(job.0);
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .map_err(|_| EngineError::LaunchFailed)?;
        let child = cmd.spawn().map_err(|_| EngineError::LaunchFailed)?;
        let process = child.raw_handle().ok_or(EngineError::LaunchFailed)?;
        AssignProcessToJobObject(job, HANDLE(process)).map_err(|_| EngineError::LaunchFailed)?;
        Ok((child, owner))
    }
}

pub(super) fn choose(owner: isize) -> Result<Option<PathBuf>, EngineError> {
    let mut path = vec![0u16; 32768];
    let mut dialog = OPENFILENAMEW {
        lStructSize: size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: HWND(owner as _),
        lpstrFilter: w!("Codex (codex.exe)\0codex.exe\0"),
        lpstrFile: PWSTR(path.as_mut_ptr()),
        nMaxFile: path.len() as u32,
        Flags: OFN_EXPLORER
            | OFN_NOCHANGEDIR
            | OFN_DONTADDTORECENT
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST,
        ..Default::default()
    };
    // 缓冲区和所属窗口在同步对话框返回前保持有效。
    if !unsafe { GetOpenFileNameW(&mut dialog) }.as_bool() {
        return if unsafe { CommDlgExtendedError() }.0 == 0 {
            Ok(None)
        } else {
            Err(EngineError::Dialog)
        };
    }
    let end = path
        .iter()
        .position(|&c| c == 0)
        .ok_or(EngineError::Dialog)?;
    Ok(Some(OsString::from_wide(&path[..end]).into()))
}

// 在系统完成整个签名链验证后，只检查该链的实际签名者。关闭状态前不保留证书指针。
fn trusted_signer(state: HANDLE, expected: &str) -> bool {
    unsafe {
        let data = WTHelperProvDataFromStateData(state);
        if data.is_null() {
            return false;
        }
        let signer = WTHelperGetProvSignerFromChain(data, 0, false, 0);
        if signer.is_null() {
            return false;
        }
        let Some(cert) = WTHelperGetProvCertFromChain(signer, 0).as_ref() else {
            return false;
        };
        let mut name = [0u16; 128];
        let len = CertGetNameStringW(
            cert.pCert,
            CERT_NAME_SIMPLE_DISPLAY_TYPE,
            0,
            None,
            Some(&mut name),
        );
        len > 1
            && name[..len as usize - 1]
                .iter()
                .copied()
                .eq(expected.encode_utf16())
    }
}

fn verify(path: &Path, file: &File, signer: &str) -> bool {
    let name = HSTRING::from(path.as_os_str());
    let mut info = WINTRUST_FILE_INFO {
        cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: PCWSTR(name.as_ptr()),
        hFile: HANDLE(file.as_raw_handle()),
        ..Default::default()
    };
    let mut data = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &mut info },
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // WinTrust 借用上面的文件和文件名。无论校验结果如何，都必须释放验证状态。
    unsafe {
        let valid = WinVerifyTrustEx(HWND::default(), &mut action, &mut data) == 0
            && trusted_signer(data.hWVTStateData, signer);
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrustEx(HWND::default(), &mut action, &mut data);
        valid
    }
}

pub(super) fn local_executable(path: &Path, filename: &str) -> bool {
    path.is_absolute()
        && matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        && path
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case(filename))
}

pub(super) fn verified_file(path: &Path) -> Result<(PathBuf, File), EngineError> {
    verified_binary(path, "codex.exe", "OpenAI OpCo, LLC")
}

pub(super) fn verified_binary(
    path: &Path,
    filename: &str,
    signer: &str,
) -> Result<(PathBuf, File), EngineError> {
    if !local_executable(path, filename) {
        return Err(EngineError::InvalidFile);
    }
    let path = path.canonicalize().map_err(|_| EngineError::Missing)?;
    if !local_executable(&path, filename) {
        return Err(EngineError::InvalidFile);
    }
    // 仅允许共享读取，直到握手结束都持有这个文件句柄。
    let file = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .map_err(|_| EngineError::LaunchFailed)?;
    if !verify(&path, &file, signer) {
        return Err(EngineError::Untrusted);
    }
    Ok((path, file))
}

// 桌面版 Codex 的引擎目录带版本号，通常只有从 Codex 启动的进程才会继承该 PATH。
fn codex_package_roots() -> ::windows::core::Result<Vec<PathBuf>> {
    let packages = PackageManager::new()?
        .FindPackagesByUserSecurityIdPackageFamilyNameWithPackageTypes(
            &HSTRING::new(), // 当前 Windows 用户
            &HSTRING::from("OpenAI.Codex_2p2nqsd0c76g0"),
            PackageTypes::Main,
        )?;
    Ok(packages
        .First()?
        .filter_map(|package| package.InstalledPath().ok())
        .map(|path| PathBuf::from(path.to_os_string()))
        .collect())
}

fn discover_in(
    path: &OsStr,
    package_roots: impl FnOnce() -> Vec<PathBuf>,
) -> Result<(PathBuf, File), EngineError> {
    let on_path = env::split_paths(path).flat_map(|dir| {
        let npm = dir.join("node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe");
        [dir.join("codex.exe"), npm]
    });
    let packaged = std::iter::once_with(package_roots)
        .flatten()
        .map(|root| root.join("app/resources/codex.exe"));
    let mut last = EngineError::Missing;
    for candidate in on_path.chain(packaged) {
        if !local_executable(&candidate, "codex.exe") || !candidate.is_file() {
            continue;
        }
        match verified_file(&candidate) {
            Ok(file) => return Ok(file),
            Err(error) => last = error,
        }
    }
    Err(last)
}

pub(super) fn discover() -> Result<(PathBuf, File), EngineError> {
    let path = env::var_os("PATH").unwrap_or_default();
    discover_in(&path, || codex_package_roots().unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_the_packaged_engine_without_a_path_entry_and_requires_a_signature() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("应用目录/Codex 1.2.3");
        let resources = root.join("app/resources");
        std::fs::create_dir_all(&resources).unwrap();
        let discover = || discover_in(OsStr::new(""), || vec![root.clone()]).unwrap_err();
        assert_eq!(discover(), EngineError::Missing);
        std::fs::write(resources.join("codex.exe"), b"unsigned").unwrap();
        assert_eq!(discover(), EngineError::Untrusted);
    }
}
