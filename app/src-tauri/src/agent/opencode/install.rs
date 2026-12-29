use super::*;
use flate2::read::GzDecoder;
use sha2::Sha512;
use std::io::{self, Write};
use std::sync::Arc;

fn pin_stage(mut binary: Binary, staging: tempfile::TempDir) -> (Arc<tempfile::TempDir>, Binary) {
    let staging = Arc::new(staging);
    binary.staging = Some(Arc::clone(&staging));
    (staging, binary)
}

fn failure<T>(_: T) -> EngineError {
    EngineError::Download
}

fn unpack(archive: &Path, output: &Path, release: &'static Release) -> Result<Binary> {
    // Never unpack archive paths, links or permissions. Only copy the pinned file.
    let mut tar = tar::Archive::new(GzDecoder::new(File::open(archive).map_err(failure)?));
    for entry in tar.entries().map_err(failure)? {
        let mut entry = entry.map_err(failure)?;
        if entry.path_bytes().as_ref() != b"package/bin/opencode.exe" {
            continue;
        }
        if !entry.header().entry_type().is_file() || entry.size() != release.binary_len {
            return Err(EngineError::InvalidFile);
        }
        let mut file = File::create_new(output).map_err(failure)?;
        if io::copy(&mut entry, &mut file).map_err(failure)? != release.binary_len {
            return Err(EngineError::InvalidFile);
        }
        file.sync_all().map_err(failure)?;
        drop(file);
        return verified(output, release);
    }
    Err(EngineError::InvalidFile)
}

fn space(dir: &Path, release: &Release) -> Result<()> {
    use ::windows::{core::HSTRING, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    let mut bytes = 0;
    unsafe {
        GetDiskFreeSpaceExW(
            &HSTRING::from(dir.as_os_str()),
            Some(&mut bytes),
            None,
            None,
        )
    }
    .map_err(failure)?;
    capacity(bytes, release)
}
fn capacity(bytes: u64, release: &Release) -> Result<()> {
    if bytes < release.binary_len + release.length + 32 * 1024 * 1024 {
        return Err(EngineError::Space);
    }
    Ok(())
}
pub(super) async fn prepare(
    dir: &Path,
    release: &'static Release,
    source: Option<PathBuf>,
) -> Result<(Arc<tempfile::TempDir>, EngineInfo)> {
    space(dir, release)?;
    let staging = tempfile::tempdir_in(dir).map_err(failure)?;
    let archive = staging.path().join("package.tgz");
    let mut file = File::create_new(&archive).map_err(failure)?;
    let mut sha = Sha512::new();
    let mut size = 0;
    let mut write = |chunk: &[u8]| -> Result<()> {
        size += chunk.len() as u64;
        if size > release.length {
            return Err(EngineError::Download);
        }
        sha.update(chunk);
        file.write_all(chunk).map_err(failure)?;
        manager::BYTES.store(size, std::sync::atomic::Ordering::Relaxed);
        Ok(())
    };
    if let Some(path) = source {
        use std::io::Read;
        let mut input = File::open(path).map_err(failure)?;
        let mut buffer = vec![0; 256 * 1024];
        loop {
            let n = input.read(&mut buffer).map_err(failure)?;
            if n == 0 {
                break;
            }
            write(&buffer[..n])?;
            tokio::task::yield_now().await;
        }
    } else {
        tokio::time::timeout(Duration::from_secs(1200), fetch(release, &mut write))
            .await
            .map_err(failure)??;
    }
    drop(file);
    if size != release.length || format!("{:x}", sha.finalize()) != release.sha512 {
        return Err(EngineError::Untrusted);
    }
    let (staging, binary) = tauri::async_runtime::spawn_blocking(move || {
        unpack(&archive, &staging.path().join(EXE), release)
            .map(|binary| pin_stage(binary, staging))
    })
    .await
    .map_err(failure)??;
    Ok((staging, check(binary).await?))
}

#[test]
fn cancelling_after_unpack_releases_staging_after_the_executable() {
    use std::os::windows::fs::OpenOptionsExt;
    let parent = tempfile::tempdir().unwrap();
    for checking in [false, true] {
        let stage = tempfile::tempdir_in(parent.path()).unwrap();
        let path = stage.path().join(EXE);
        std::fs::write(&path, b"fixture").unwrap();
        std::fs::write(stage.path().join("package.tgz"), b"archive").unwrap();
        let binary = Binary {
            _file: File::options()
                .read(true)
                .share_mode(1)
                .open(&path)
                .unwrap(),
            path,
            staging: None,
            release: server_release(),
            lease: None,
        };
        let result = pin_stage(binary, stage);
        if checking {
            let (owner, in_use) = result;
            drop(owner);
            assert!(in_use.path.is_file());
            drop(in_use);
        } else {
            // A cancelled spawn_blocking task drops its unclaimed output as a tuple.
            drop(result);
        }
        assert!(std::fs::read_dir(parent.path()).unwrap().next().is_none());
    }
}

#[test]
fn reserve_for_archive_binary_and_self_check() {
    let r = &RELEASES[0];
    assert_eq!(
        capacity(r.length + r.binary_len, r),
        Err(EngineError::Space)
    );
    assert_eq!(
        capacity(r.length + r.binary_len + 32 * 1024 * 1024, r),
        Ok(())
    );
}

const BLOCK: u64 = 2 * 1024 * 1024;
fn bounds(start: u64, total: u64) -> (u64, String) {
    let end = (start + BLOCK).min(total) - 1;
    (end, format!("bytes {start}-{end}/{total}"))
}

async fn segment(client: &reqwest::Client, url: &str, start: u64, total: u64) -> Result<Vec<u8>> {
    let (end, range) = bounds(start, total);
    let mut response = client
        .get(url)
        .header(reqwest::header::RANGE, format!("bytes={start}-{end}"))
        .send()
        .await
        .map_err(failure)?;
    if response.status() != 206
        || response
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .is_none_or(|v| v != range.as_str())
    {
        return Err(EngineError::Download);
    }
    let length = (end - start + 1) as usize;
    let mut bytes = Vec::with_capacity(length);
    while let Some(chunk) = response.chunk().await.map_err(failure)? {
        if bytes.len() + chunk.len() > length {
            return Err(EngineError::Download);
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() != length {
        return Err(EngineError::Download);
    }
    Ok(bytes)
}

async fn fetch(
    release: &Release,
    write: &mut (impl FnMut(&[u8]) -> Result<()> + Send),
) -> Result<()> {
    use futures_util::{stream, StreamExt};
    let filename = release
        .package
        .rsplit('/')
        .next()
        .ok_or(EngineError::Incompatible)?;
    let url = format!(
        "https://registry.npmjs.org/{}/-/{filename}-{}.tgz",
        release.package, release.version
    );
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(45))
        .build()
        .map_err(failure)?;
    // Bounded, ordered buffering keeps a single sequential SHA-512 and a single archive writer.
    let total = release.length;
    let blocks = stream::iter((0..total).step_by(BLOCK as usize))
        .map(move |start| {
            let client = client.clone();
            let url = url.clone();
            async move {
                for attempt in 0..3 {
                    if attempt > 0 {
                        tokio::time::sleep(Duration::from_millis(attempt * 600)).await;
                    }
                    if let Ok(bytes) = segment(&client, &url, start, total).await {
                        return Ok(bytes);
                    }
                }
                Err(EngineError::Download)
            }
        })
        .buffered(4);
    futures_util::pin_mut!(blocks);
    while let Some(bytes) = blocks.next().await {
        write(&bytes?)?;
    }
    Ok(())
}

#[test]
fn range_boundaries_cover_partial_and_exact_final_blocks() {
    assert_eq!(bounds(0, 1), (0, "bytes 0-0/1".into()));
    assert_eq!(bounds(BLOCK, BLOCK + 3).0, BLOCK + 2);
    assert_eq!(bounds(0, BLOCK).0, BLOCK - 1);
}
