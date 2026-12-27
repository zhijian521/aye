use super::{
    store, AccountHttp, ChatState, Draft, Editor, Error, Opened, Provider, ProviderState, Result,
    Selection, State, Uuid,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

// v2 = salt (16) || nonce (12) || AES-256-GCM ciphertext with tag.
// A fresh salt per upload, a separate random nonce per provider.
const LIMIT: usize = 262144;
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CloudKey {
    alias: String,
    enabled: bool,
    primary: bool,
    secret: String,
}

impl Drop for CloudKey {
    fn drop(&mut self) {
        self.secret.zeroize();
    }
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| Error::Storage)?;
    Ok(bytes)
}

fn derive(password: &str, salt: &[u8]) -> Result<aead::LessSafeKey> {
    let mut bytes = Zeroizing::new([0u8; 32]);
    if password.len() != 6 || !password.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(Error::InvalidInput);
    }
    // Keep these parameters fixed for all v2 snapshots.
    let params = argon2::Params::new(64 * 1024, 3, 1, Some(32)).map_err(|_| Error::Storage)?;
    argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, bytes.as_mut())
        .map_err(|_| Error::Storage)?;
    Ok(aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, bytes.as_ref()).map_err(|_| Error::Storage)?,
    ))
}

fn binding(owner: &str, draft: &Draft) -> Result<aead::Aad<Vec<u8>>> {
    let mut public = draft.clone();
    public.alias.clear();
    let scope = "aye/agent/cloud/v2";
    serde_json::to_vec(&(scope, owner, public))
        .map(aead::Aad::from)
        .map_err(|_| Error::Storage)
}

fn seal(
    db: &Connection,
    owner: &str,
    service: &store::Service,
    salt: &[u8; 16],
    key: &aead::LessSafeKey,
) -> Result<String> {
    let provider = &service.provider;
    let mut keys = Vec::new();
    let mut query =
        db.prepare("SELECT sealed FROM credentials WHERE owner=?1 AND provider_id=?2 AND id=?3")?;
    for info in &service.keys {
        let mut bound = provider.clone();
        bound.credential_id = info.id.clone();
        bound.sealed = query.query_row(params![owner, provider.id, info.id], |row| row.get(0))?;
        let bytes = bound.open_key(owner)?;
        keys.push(CloudKey {
            alias: info.alias.clone(),
            primary: info.id == provider.credential_id,
            enabled: info.enabled,
            secret: std::str::from_utf8(&bytes)
                .map_err(|_| Error::InvalidKey)?
                .to_owned(),
        });
    }
    let nonce = random::<12>()?;
    let mut body = Zeroizing::new(serde_json::to_vec(&keys).map_err(|_| Error::Storage)?);
    key.seal_in_place_append_tag(
        aead::Nonce::assume_unique_for_key(nonce),
        binding(owner, &provider.draft)?,
        &mut *body,
    )
    .map_err(|_| Error::Storage)?;
    let bundle = format!(
        "v2.{}",
        URL_SAFE_NO_PAD.encode([salt.as_slice(), &nonce, &body].concat())
    );
    if bundle.len() > LIMIT {
        return Err(Error::InvalidInput);
    }
    Ok(bundle)
}

fn unpack(bundle: &str) -> Result<Vec<u8>> {
    if !(65..=LIMIT).contains(&bundle.len()) {
        return Err(Error::InvalidInput);
    }
    let encoded = bundle.strip_prefix("v2.").ok_or(Error::InvalidInput)?;
    URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| Error::InvalidInput)
}

fn unlock(
    data: Vec<u8>,
    owner: &str,
    draft: &Draft,
    key: &aead::LessSafeKey,
) -> Result<Vec<CloudKey>> {
    let mut bytes = Zeroizing::new(data);
    let nonce =
        aead::Nonce::try_assume_unique_for_key(&bytes[16..28]).map_err(|_| Error::InvalidInput)?;
    let plaintext = key
        .open_in_place(nonce, binding(owner, draft)?, &mut bytes[28..])
        .map_err(|_| Error::InvalidKey)?;
    serde_json::from_slice(plaintext).map_err(|_| Error::InvalidKey)
}

fn signed_in(editor: &mut Editor) -> Result<()> {
    if editor.account.is_none() {
        return Err(Error::SignInRequired);
    }
    if editor.testing.is_some() {
        return Err(Error::Stale);
    }
    Ok(())
}

async fn derive_async(password: String, salt: [u8; 16]) -> Result<aead::LessSafeKey> {
    let password = Zeroizing::new(password);
    tauri::async_runtime::spawn_blocking(move || derive(&password, &salt))
        .await
        .map_err(|_| Error::Storage)?
}

#[tauri::command]
pub async fn seal_agent_providers(
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    password: String,
    selections: Vec<Selection>,
) -> Result<Vec<String>> {
    state.with(&edit_id, &client, signed_in)?;
    let salt = random::<16>()?;
    let key = derive_async(password, salt).await?;
    state.with(&edit_id, &client, |editor| {
        signed_in(editor)?;
        let mut db = store::open(&editor.path)?;
        let tx = db.transaction()?;
        let services = store::list(&tx, &editor.owner)?;
        if services.len() != selections.len() || services.len() > 30 {
            return Err(Error::Stale);
        }
        services
            .iter()
            .zip(selections)
            .map(|(service, selection)| {
                if service.provider.id != selection.id
                    || service.version != selection.version
                    || service.provider.credential_id != selection.key_id
                {
                    return Err(Error::Stale);
                }
                seal(&tx, &editor.owner, service, &salt, &key)
            })
            .collect()
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Restore {
    draft: Draft,
    key_bundle: String,
    target: Option<Selection>,
}

#[tauri::command]
pub async fn restore_agent_provider(
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    chats: State<'_, ChatState>,
    edit_id: String,
    password: String,
    input: Restore,
) -> Result<Opened> {
    state.with(&edit_id, &client, signed_in)?;
    let data = unpack(&input.key_bundle)?;
    let key = derive_async(
        password,
        data[..16].try_into().map_err(|_| Error::InvalidInput)?,
    )
    .await?;
    state.with(&edit_id, &client, |editor| {
        signed_in(editor)?;
        let draft = input.draft.validate()?;
        let keys = unlock(data, &editor.owner, &draft, &key)?;
        let mut db = store::open(&editor.path)?;
        install(&mut db, &editor.owner, draft, keys, input.target.as_ref())?;
        if let Some(target) = input.target {
            chats.revoke(&editor.owner, &target.id, None);
        }
        editor.vision = None;
        editor.refresh()
    })
}

// Replace only the explicitly selected version at the same endpoint. Preserve local
// history, project links and active service, and invalidate old credentials atomically.
fn install(
    db: &mut Connection,
    owner: &str,
    draft: Draft,
    keys: Vec<CloudKey>,
    target: Option<&Selection>,
) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = target
        .map(|s| s.id.clone())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let models = serde_json::to_string(&draft.models).map_err(|_| Error::Storage)?;
    let settings = serde_json::to_string(&draft.model_settings).map_err(|_| Error::Storage)?;
    if let Some(selected) = target {
        let (old, _) = store::check(&tx, owner, selected)?;
        if old.draft.base_url != draft.base_url || old.draft.name != draft.name {
            return Err(Error::Stale);
        }
        tx.execute(
            "DELETE FROM credentials WHERE owner=?1 AND provider_id=?2",
            params![owner, id],
        )?;
        tx.execute(
            "UPDATE providers SET revision=revision+1, version=version+1,
             model=?3, models=?4, effort=?5, context_window=?6, model_settings=?7
             WHERE owner=?1 AND id=?2",
            params![
                owner,
                id,
                draft.model,
                models,
                draft.effort,
                draft.context_window,
                settings
            ],
        )?;
    } else {
        tx.execute(
            "INSERT INTO providers(owner,id,name,base_url,model,models,effort,context_window,
             model_settings,credential_id,revision,enabled,is_default)
             SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,'',1,first,first FROM (SELECT NOT EXISTS(SELECT 1 FROM providers WHERE owner=?1) AS first)",
          params![owner,id,draft.name,draft.base_url,draft.model,models,draft.effort,draft.context_window,settings],
        )?;
    }
    let mut primary = String::new();
    let mut aliases = std::collections::HashSet::new();
    for item in keys {
        let local = Draft {
            alias: item.alias.clone(),
            ..draft.clone()
        }
        .validate()?;
        if !aliases.insert(local.alias.clone()) {
            return Err(Error::DuplicateAlias);
        }
        let bound = Provider::bind(owner, id.clone(), local, &item.secret)?;
        if item.primary {
            if !primary.is_empty() || !item.enabled {
                return Err(Error::InvalidKey);
            }
            primary = bound.credential_id.clone();
        }
        tx.execute(
            "INSERT INTO credentials(owner,provider_id,id,alias,sealed,enabled) VALUES(?1,?2,?3,?4,?5,?6)",
            params![owner,id,bound.credential_id,bound.draft.alias,bound.sealed,item.enabled],
        )?;
    }
    tx.execute(
        "UPDATE providers SET credential_id=?3, enabled=enabled AND ?3<>'',
         is_default=is_default AND ?3<>'' WHERE owner=?1 AND id=?2",
        params![owner, id, primary],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protected_snapshot_roundtrip_is_bound_and_atomic() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = store::open(&dir.path().join("one.sqlite")).unwrap();
        let mut other = store::open(&dir.path().join("two.sqlite")).unwrap();
        let owner = "account-a";
        let draft: Draft = serde_json::from_value(serde_json::json!({
            "name":"Sample", "model":"second", "models":["first"],
            "modelSettings":{"first":{"contextWindow":4096}},
            "baseUrl":"https://example.org/v1", "alias":"primary"
        }))
        .unwrap();
        let entries = || {
            vec![
                CloudKey {
                    alias: "one".into(),
                    enabled: true,
                    primary: true,
                    secret: "test-only-one".into(),
                },
                CloudKey {
                    alias: "two".into(),
                    enabled: false,
                    primary: false,
                    secret: "test-only-two".into(),
                },
            ]
        };
        install(&mut db, owner, draft.clone(), entries(), None).unwrap();
        let service = store::list(&db, owner).unwrap().remove(0);
        let salt = random().unwrap();
        for invalid in [
            "12345",
            "1234567",
            "12345a",
            "１２３４５６",
            "test passphrase",
        ] {
            assert!(derive(invalid, &salt).is_err());
        }
        let key = derive("012345", &salt).unwrap();
        let bundle = seal(&db, owner, &service, &salt, &key).unwrap();
        assert_ne!(bundle, seal(&db, owner, &service, &salt, &key).unwrap());
        assert!(!bundle.contains("test-only"));
        let open =
            |who, d: &Draft, k: &aead::LessSafeKey| unlock(unpack(&bundle).unwrap(), who, d, k);
        assert!(open("account-b", &draft, &key).is_err());
        assert!(open(owner, &draft, &derive("012346", &salt).unwrap()).is_err());
        let mut changed = draft.clone();
        changed.base_url = "https://other.example/v1".into();
        assert!(open(owner, &changed, &key).is_err());
        let mut broken = unpack(&bundle).unwrap();
        broken[30] ^= 1;
        assert!(unlock(broken, owner, &draft, &key).is_err());
        assert!(unpack("v2.short").is_err());
        assert!(bundle.starts_with("v2."));
        assert!(unpack(&bundle.replacen("v2.", "v1.", 1)).is_err());
        install(
            &mut other,
            owner,
            draft.clone(),
            open(owner, &draft, &key).unwrap(),
            None,
        )
        .unwrap();
        let loaded = store::load(&other, owner).unwrap().unwrap();
        assert_eq!(loaded.open_key(owner).unwrap().as_slice(), b"test-only-one");
        assert_ne!(loaded.id, service.provider.id);
        assert_eq!(loaded.draft.model, "second");
        let restored = store::list(&other, owner).unwrap().remove(0);
        assert_eq!(restored.keys.len(), 2);
        assert!(!restored.keys[1].enabled);
        assert_eq!(restored.keys[1].alias, "two");
        let selection = Selection {
            id: loaded.id.clone(),
            version: restored.version,
            key_id: loaded.credential_id.clone(),
        };
        let mut bad = entries();
        bad[1].secret.clear();
        assert!(install(&mut other, owner, draft.clone(), bad, Some(&selection)).is_err());
        assert_eq!(
            store::load(&other, owner).unwrap().unwrap().credential_id,
            loaded.credential_id
        );
        install(
            &mut other,
            owner,
            draft.clone(),
            entries(),
            Some(&selection),
        )
        .unwrap();
        assert!(install(&mut other, owner, draft, entries(), Some(&selection)).is_err());
        assert_eq!(store::list(&other, owner).unwrap().len(), 1);
        assert_eq!(store::load(&other, owner).unwrap().unwrap().id, loaded.id);
    }
}
