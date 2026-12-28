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
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD,
                THREADENTRY32,
            },
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicAccountingInformation,
                JobObjectExtendedLimitInformation, QueryInformationJobObject,
                SetInformationJobObject, TerminateJobObject,
                JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
            Threading::{
                OpenThread, ResumeThread, CREATE_NO_WINDOW, CREATE_SUSPENDED, THREAD_SUSPEND_RESUME,
            },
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
    time::Duration,
};

// 自检和纯文本对话各限一个进程。禁止启动子进程，超时或 Aye 退出时由系统收尾。
pub(super) fn start_probe(
    cmd: &mut tokio::process::Command,
) -> Result<(tokio::process::Child, OwnedHandle), EngineError> {
    start_job(cmd, 1, false)
}

const DEVELOPMENT_PROCESSES: u32 = 64;

// Only an explicitly selected native development turn needs a shell and its children.
pub(super) fn start_development(
    cmd: &mut tokio::process::Command,
) -> Result<(tokio::process::Child, OwnedHandle), EngineError> {
    start_job(cmd, DEVELOPMENT_PROCESSES, false)
}

pub(super) fn start_server(
    cmd: &mut tokio::process::Command,
    development: bool,
) -> Result<(tokio::process::Child, OwnedHandle), EngineError> {
    cmd.creation_flags(CREATE_NO_WINDOW.0 | CREATE_SUSPENDED.0);
    let processes = if development {
        DEVELOPMENT_PROCESSES
    } else {
        2
    };
    start_job(cmd, processes, true)
}

pub(super) async fn stop_server(job: OwnedHandle) -> Result<(), EngineError> {
    unsafe {
        TerminateJobObject(HANDLE(job.as_raw_handle()), 1)
            .map_err(|_| EngineError::LaunchFailed)?;
    }
    // Wait for every member to exit before releasing the verified binary and its lease.
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let mut state = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            unsafe {
                QueryInformationJobObject(
                    Some(HANDLE(job.as_raw_handle())),
                    JobObjectBasicAccountingInformation,
                    std::ptr::from_mut(&mut state).cast(),
                    size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                    None,
                )
                .map_err(|_| EngineError::LaunchFailed)?;
            }
            if state.ActiveProcesses == 0 {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .map_err(|_| EngineError::Timeout)?
}

fn start_job(
    cmd: &mut tokio::process::Command,
    processes: u32,
    suspended: bool,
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
        if suspended {
            resume_initial_thread(child.id().ok_or(EngineError::LaunchFailed)?)?;
        }
        Ok((child, owner))
    }
}

// The trusted executable must join its Job before any of its code can start a child.
fn resume_initial_thread(pid: u32) -> Result<(), EngineError> {
    unsafe {
        let failed = |_| EngineError::LaunchFailed;
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0).map_err(failed)?;
        let _snapshot = OwnedHandle::from_raw_handle(snapshot.0);
        let mut entry = THREADENTRY32 {
            dwSize: size_of::<THREADENTRY32>() as u32,
            ..Default::default()
        };
        Thread32First(snapshot, &mut entry).map_err(failed)?;
        loop {
            if entry.th32OwnerProcessID == pid {
                let thread =
                    OpenThread(THREAD_SUSPEND_RESUME, false, entry.th32ThreadID).map_err(failed)?;
                let _thread = OwnedHandle::from_raw_handle(thread.0);
                return match ResumeThread(thread) {
                    1 => Ok(()),
                    _ => Err(EngineError::LaunchFailed),
                };
            }
            entry.dwSize = size_of::<THREADENTRY32>() as u32;
            Thread32Next(snapshot, &mut entry).map_err(failed)?;
        }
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
