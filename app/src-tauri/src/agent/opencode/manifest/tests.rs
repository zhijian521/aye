use super::*;
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use std::env;

const NOW: u64 = 2_000_000_000;

fn signer() -> Ed25519KeyPair {
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
    Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap()
}

fn document(issued_at: u64) -> Document<'static> {
    Document {
        kind: "aye/opencode-downloads/v1",
        client: CLIENT,
        platform: "windows-x64",
        issued_at,
        expires_at: issued_at + 60,
        releases: vec![RELEASES[0]],
    }
}

fn sign(key: &Ed25519KeyPair, payload: &[u8]) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "payload": STANDARD.encode(payload),
        "signature": STANDARD.encode(key.sign(payload).as_ref())
    }))
    .unwrap()
}

fn signed(key: &Ed25519KeyPair, doc: &Document) -> Vec<u8> {
    sign(key, &serde_json::to_vec(doc).unwrap())
}

#[test]
fn signature_scope_and_package_pins() {
    let signer = signer();
    let public = signer.public_key().as_ref();
    let mut doc = document(NOW);
    let bytes = signed(&signer, &doc);
    assert!(verify(&bytes, public, NOW).is_some());
    assert!(verify(&bytes, &[0; 32], NOW).is_none());
    let mut altered: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    altered["payload"] = serde_json::json!(STANDARD.encode(b"{}"));
    assert!(verify(&serde_json::to_vec(&altered).unwrap(), public, NOW).is_none());
    assert!(verify(&[b' '; MAX_BYTES + 1], public, NOW).is_none());
    for (field, value) in [
        ("kind", serde_json::json!("other")),
        ("client", serde_json::json!("0.0.0")),
        ("platform", serde_json::json!("windows-arm64")),
        ("issuedAt", serde_json::json!(NOW + 1)),
        ("expiresAt", serde_json::json!(NOW + MAX_LIFETIME + 1)),
        ("unknown", serde_json::json!(true)),
    ] {
        let mut bad = serde_json::to_value(&doc).unwrap();
        bad[field] = value;
        assert!(verify(
            &sign(&signer, &serde_json::to_vec(&bad).unwrap()),
            public,
            NOW
        )
        .is_none());
    }
    for field in [
        "version",
        "adapter",
        "package",
        "length",
        "binaryLen",
        "sha256",
        "sha512",
    ] {
        let mut bad = serde_json::to_value(&doc).unwrap();
        let value = &mut bad["releases"][0][field];
        *value = if value.is_number() {
            1.into()
        } else {
            "mismatch".into()
        };
        assert!(verify(
            &sign(&signer, &serde_json::to_vec(&bad).unwrap()),
            public,
            NOW
        )
        .is_none());
    }
    doc.releases.push(RELEASES[0]);
    assert!(verify(&signed(&signer, &doc), public, NOW).is_none());
}

#[test]
fn missing_invalid_and_expired_remote_only_use_fresh_cache() {
    let signer = signer();
    let public = signer.public_key().as_ref();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("downloads.json");
    let r = &RELEASES[0];
    let fresh = signed(&signer, &document(NOW));
    assert_eq!(
        decide(&path, public, None, NOW, r),
        Err(EngineError::ManifestUnavailable)
    );
    assert_eq!(
        decide(&path, public, Some(&fresh), NOW + 60, r),
        Err(EngineError::ManifestUnavailable)
    );
    assert_eq!(decide(&path, public, Some(&fresh), NOW, r), Ok(()));
    assert_eq!(decide(&path, public, Some(b"invalid"), NOW + 59, r), Ok(()));
    assert_eq!(decide(&path, public, None, NOW + 59, r), Ok(()));
    assert_eq!(
        decide(&path, public, None, NOW + 60, r),
        Err(EngineError::ManifestUnavailable)
    );
    fs::write(&path, b"bad cache").unwrap();
    assert_eq!(
        decide(&path, public, None, NOW, r),
        Err(EngineError::ManifestUnavailable)
    );
}

#[test]
fn withdraw_without_online_rollback_and_reenable() {
    let signer = signer();
    let public = signer.public_key().as_ref();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("downloads.json");
    let r = &RELEASES[0];
    let first = signed(&signer, &document(NOW));
    let mut doc = document(NOW + 1);
    doc.releases.clear();
    let withdrawal = signed(&signer, &doc);
    assert_eq!(decide(&path, public, Some(&first), NOW, r), Ok(()));
    assert_eq!(
        decide(&path, public, Some(&withdrawal), NOW + 1, r),
        Err(EngineError::ReleaseUnavailable)
    );
    assert_eq!(
        decide(&path, public, Some(&first), NOW + 2, r),
        Err(EngineError::ReleaseUnavailable)
    );
    assert_eq!(
        decide(&path, public, None, NOW + 2, r),
        Err(EngineError::ReleaseUnavailable)
    );
    let conflict = signed(&signer, &document(NOW + 1));
    assert_eq!(
        decide(&path, public, Some(&conflict), NOW + 2, r),
        Err(EngineError::ManifestUnavailable)
    );
    let restore = signed(&signer, &document(NOW + 2));
    assert_eq!(decide(&path, public, Some(&restore), NOW + 2, r), Ok(()));
    assert_eq!(decide(&path, public, None, NOW + 2, r), Ok(()));
    let old = Release {
        version: "1.19.6",
        adapter: "acp",
        ..*r
    };
    assert_eq!(
        decide(&path, public, None, NOW + 2, &old),
        Err(EngineError::ReleaseUnavailable)
    );
}

#[test]
fn config_accepts_only_https_domains_and_ed25519_keys() {
    let key = STANDARD.encode([5; 32]);
    assert!(Config::new("https://example.test/opencode/manifest.json", &key).is_some());
    for bad in [
        "http://example.test/manifest.json",
        "https://operator:secret@example.test/manifest.json",
        "https://127.0.0.1/manifest.json",
        "https://example.test/manifest.json#id",
        "https://example.test/m?secret=true",
    ] {
        assert!(Config::new(bad, &key).is_none());
    }
    assert!(Config::new("https://example.test/manifest.json", "wrong").is_none());
}

fn preflight_inputs() -> (Config, Vec<u8>) {
    let url = env::var("AYE_PREFLIGHT_MANIFEST_URL").unwrap();
    let key = env::var("AYE_PREFLIGHT_MANIFEST_KEY").unwrap();
    let config = Config::new(&url, &key).expect("invalid distribution URL or public key");
    let path = PathBuf::from(env::var_os("AYE_PREFLIGHT_MANIFEST_FILE").unwrap());
    let bytes = read_cache(&path).expect("invalid manifest file");
    (config, bytes)
}

fn current_manifest(bytes: &[u8], key: &[u8], now: u64) -> Option<Manifest> {
    verify(bytes, key, now).filter(|manifest| manifest.expires_at > now)
}

fn matches_artifact(expected: &Manifest, remote: &[u8], key: &[u8], now: u64) -> bool {
    expected.expires_at > now
        && current_manifest(remote, key, now).is_some_and(|value| value.digest == expected.digest)
}

#[test]
fn online_preflight_requires_the_same_current_signed_payload() {
    let signer = signer();
    let public = signer.public_key().as_ref();
    let current = signed(&signer, &document(NOW));
    let expected = current_manifest(&current, public, NOW).unwrap();
    let mut pretty = current.clone();
    pretty.push(b'\n');
    assert!(matches_artifact(&expected, &pretty, public, NOW));
    for bad in [
        signed(&signer, &document(NOW - 1)),
        signed(&self::signer(), &document(NOW)),
        b"invalid".to_vec(),
        vec![b' '; MAX_BYTES + 1],
    ] {
        assert!(!matches_artifact(&expected, &bad, public, NOW));
    }
    assert!(!matches_artifact(&expected, &current, public, NOW + 60));
}

#[test]
#[ignore = "Requires distribution preflight inputs from the signing tool"]
fn opencode_signed_manifest_artifact() {
    let (config, bytes) = preflight_inputs();
    assert!(
        current_manifest(&bytes, &config.key, timestamp().unwrap()).is_some(),
        "manifest is invalid or expired"
    );
}

#[test]
#[ignore = "Requires a deployed HTTPS manifest and distribution preflight inputs"]
fn opencode_signed_manifest_online() {
    tauri::async_runtime::block_on(async {
        let (config, bytes) = preflight_inputs();
        let expected = current_manifest(&bytes, &config.key, timestamp().unwrap())
            .expect("local manifest is invalid or expired");
        let client = client().build().expect("HTTPS client unavailable");
        let remote = fetch(&client, config.url)
            .await
            .expect("cannot fetch the HTTPS manifest");
        assert!(
            matches_artifact(&expected, &remote, &config.key, timestamp().unwrap()),
            "HTTPS manifest is invalid, expired, or differs from the local artifact"
        );
    });
}

#[test]
#[ignore = "Requires the local HTTPS fixture and its temporary CA"]
fn opencode_manifest_https_transport() {
    tauri::async_runtime::block_on(async {
        let (config, bytes) = preflight_inputs();
        assert_eq!(config.url.host_str(), Some("localhost"));
        let ca_path = env::var_os("AYE_PREFLIGHT_TEST_CA").unwrap();
        let ca = reqwest::Certificate::from_pem(&fs::read(ca_path).unwrap()).unwrap();
        let client = client()
            .add_root_certificate(ca)
            .no_proxy()
            .build()
            .unwrap();
        let expected = current_manifest(&bytes, &config.key, timestamp().unwrap()).unwrap();
        let remote = fetch(&client, config.url.join("/current").unwrap())
            .await
            .expect("fixture did not return its current manifest");
        assert!(matches_artifact(
            &expected,
            &remote,
            &config.key,
            timestamp().unwrap()
        ));
        for route in ["/redirect", "/missing", "/large", "/stream", "/interrupted"] {
            assert!(
                fetch(&client, config.url.join(route).unwrap())
                    .await
                    .is_none(),
                "HTTPS response unexpectedly accepted for {route}"
            );
        }
    });
}
