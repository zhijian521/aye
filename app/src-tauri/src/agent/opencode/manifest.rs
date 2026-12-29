use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::Deserialize;
use std::{
    fs,
    io::{Read, Write},
    os::windows::fs::MetadataExt,
    time::{SystemTime, UNIX_EPOCH},
};

const CLIENT: &str = env!("CARGO_PKG_VERSION");
const MAX_BYTES: usize = 32 * 1024;
const MAX_LIFETIME: u64 = 7 * 24 * 60 * 60;

struct Config {
    url: reqwest::Url,
    key: [u8; 32],
}

impl Config {
    fn new(url: &str, key: &str) -> Option<Self> {
        let url = reqwest::Url::parse(url).ok()?;
        if url.scheme() != "https"
            || url.domain().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || url.query().is_some()
        {
            return None;
        }
        Some(Self {
            url,
            key: STANDARD.decode(key).ok()?.try_into().ok()?,
        })
    }

    fn embedded() -> Result<Option<Self>> {
        match (
            option_env!("AYE_OPENCODE_MANIFEST_URL"),
            option_env!("AYE_OPENCODE_MANIFEST_PUBLIC_KEY"),
        ) {
            (None, None) => Ok(None),
            (Some(url), Some(key)) => Self::new(url, key)
                .map(Some)
                .ok_or(EngineError::ManifestUnavailable),
            _ => Err(EngineError::ManifestUnavailable),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope<'a> {
    payload: &'a str,
    signature: &'a str,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Document<'a> {
    kind: &'a str,
    client: &'a str,
    platform: &'a str,
    issued_at: u64,
    expires_at: u64,
    #[serde(borrow)]
    releases: Vec<Package<'a>>,
}

struct Manifest {
    issued_at: u64,
    expires_at: u64,
    allowed: Vec<&'static str>,
    digest: sha2::digest::Output<Sha256>,
}

fn verify(bytes: &[u8], key: &[u8], now: u64) -> Option<Manifest> {
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let envelope: Envelope = serde_json::from_slice(bytes).ok()?;
    let payload = STANDARD.decode(envelope.payload).ok()?;
    let signature = STANDARD.decode(envelope.signature).ok()?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&payload, &signature)
        .ok()?;
    let doc: Document = serde_json::from_slice(&payload).ok()?;
    if doc.kind != "aye/opencode-downloads/v1"
        || doc.client != CLIENT
        || doc.platform != "windows-x64"
        || !cfg!(target_arch = "x86_64")
        || doc.issued_at > now
        || !(1..=MAX_LIFETIME).contains(&doc.expires_at.checked_sub(doc.issued_at)?)
        || doc.releases.len() > RELEASES.len()
    {
        return None;
    }
    let mut allowed = Vec::with_capacity(doc.releases.len());
    for entry in doc.releases {
        let approved = RELEASES.iter().find(|r| **r == entry)?;
        if allowed.contains(&approved.version) {
            return None;
        }
        allowed.push(approved.version);
    }
    Some(Manifest {
        issued_at: doc.issued_at,
        expires_at: doc.expires_at,
        allowed,
        digest: Sha256::digest(&payload),
    })
}

fn read_cache(path: &Path) -> Option<Vec<u8>> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 || meta.len() > MAX_BYTES as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(bytes)
}

fn save_cache(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

fn decide(
    path: &Path,
    key: &[u8],
    received: Option<&[u8]>,
    now: u64,
    release: &Release,
) -> Result<()> {
    let cached = read_cache(path).and_then(|bytes| verify(&bytes, key, now));
    let mut current = cached;
    if let Some((bytes, remote)) = received.and_then(|bytes| {
        verify(bytes, key, now)
            .filter(|manifest| manifest.expires_at > now)
            .map(|manifest| (bytes, manifest))
    }) {
        if current
            .as_ref()
            .is_none_or(|saved| remote.issued_at > saved.issued_at)
        {
            // Persist first so a withdrawal also applies to subsequent offline attempts.
            save_cache(path, bytes).map_err(|_| EngineError::ManifestUnavailable)?;
            current = Some(remote);
        } else if current.as_ref().is_some_and(|saved| {
            saved.issued_at == remote.issued_at && saved.digest != remote.digest
        }) {
            return Err(EngineError::ManifestUnavailable);
        }
    }
    let manifest = current
        .filter(|manifest| manifest.expires_at > now)
        .ok_or(EngineError::ManifestUnavailable)?;
    if manifest.allowed.contains(&release.version) {
        Ok(())
    } else {
        Err(EngineError::ReleaseUnavailable)
    }
}

fn client() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
}

async fn fetch(client: &reqwest::Client, url: reqwest::Url) -> Option<Vec<u8>> {
    let mut response = client.get(url).send().await.ok()?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|len| len > MAX_BYTES as u64)
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

fn timestamp() -> Result<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .map_err(|_| EngineError::ManifestUnavailable)
}

pub(super) async fn authorize(dir: &Path, release: &Release) -> Result<()> {
    let Some(config) = Config::embedded()? else {
        return Ok(());
    };
    let received = if let Ok(client) = client().build() {
        fetch(&client, config.url).await
    } else {
        None
    };
    decide(
        &dir.join(format!("downloads-{CLIENT}.json")),
        &config.key,
        received.as_deref(),
        timestamp()?,
        release,
    )
}

#[cfg(test)]
mod tests;
