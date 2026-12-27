use super::EngineError;
use ::windows::{
    core::{HSTRING, PCWSTR},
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
    },
};
use std::{
    fs::{File, OpenOptions},
    mem::size_of,
    os::windows::{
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
