use super::*;
use flate2::read::GzDecoder;
use sha2::Sha512;
use std::io::{self, Write};

const URL: &str =
    "https://registry.npmjs.org/opencode-windows-x64/-/opencode-windows-x64-1.19.6.tgz";
const SHA512: &str = "a82877e213615f8c9a36639f5d95e3c5b6a2e58fc75e04e058a69393fe537c3100b3ed105abf4e16279b254fc9dedbd99c22e4b63b043005c9b28630288da6c6";
const LENGTH: u64 = 79835475;
fn failure<T>(_: T) -> EngineError {
    EngineError::Download
}

fn unpack(archive: &Path, output: &Path) -> Result<Binary> {
    // Never unpack archive paths, links or permissions. Only copy the pinned file.
    let mut tar = tar::Archive::new(GzDecoder::new(File::open(archive).map_err(failure)?));
    for entry in tar.entries().map_err(failure)? {
        let mut entry = entry.map_err(failure)?;
        if entry.path_bytes().as_ref() != b"package/bin/opencode.exe" {
            continue;
        }
        if !entry.header().entry_type().is_file() || entry.size() != BINARY_LEN {
            return Err(EngineError::InvalidFile);
        }
        let mut file = File::create_new(output).map_err(failure)?;
        if io::copy(&mut entry, &mut file).map_err(failure)? != BINARY_LEN {
            return Err(EngineError::InvalidFile);
        }
        file.sync_all().map_err(failure)?;
        drop(file);
        return verified(output);
    }
    Err(EngineError::InvalidFile)
}

pub(super) async fn download(dir: &Path) -> Result<EngineInfo> {
    std::fs::create_dir_all(dir).map_err(failure)?;
    let staging = tempfile::tempdir_in(dir).map_err(failure)?;
    let archive = staging.path().join("package.tgz");
    let staged = staging.path().join(EXE);
    let mut file = File::create_new(&archive).map_err(failure)?;
    let mut response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(failure)?
        .get(URL)
        .send()
        .await
        .map_err(failure)?;
    if response.status() != 200 || response.content_length().is_some_and(|n| n != LENGTH) {
        return Err(EngineError::Download);
    }
    let mut sha = Sha512::new();
    let mut size = 0;
    while let Some(chunk) = response.chunk().await.map_err(failure)? {
        size += chunk.len() as u64;
        if size > LENGTH {
            return Err(EngineError::Download);
        }
        sha.update(&chunk);
        file.write_all(&chunk).map_err(failure)?;
    }
    drop(file);
    if size != LENGTH || format!("{:x}", sha.finalize()) != SHA512 {
        return Err(EngineError::Untrusted);
    }
    let output = staged.clone();
    let binary = tauri::async_runtime::spawn_blocking(move || unpack(&archive, &output))
        .await
        .map_err(failure)??;
    let mut info = check(binary).await?;
    let path = dir.join(EXE);
    std::fs::rename(staged, &path).map_err(failure)?;
    info.path = path.to_string_lossy().into_owned();
    Ok(info)
}
