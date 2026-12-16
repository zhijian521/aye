use super::*;
use crate::agent::provider::{ChatProfile, ChatStorage};
use serde_json::json;

fn fixture(owner: &str, key: &str) -> (Request, ChatTarget) {
    let request = serde_json::from_value(json!({
        "editId":"editor", "providerId":"a", "revision":1,
        "choice":{"version":1,"credentialId":key,"model":"demo"},
        "chatId": Uuid::new_v4().to_string(), "requestId":Uuid::new_v4().to_string(),
        "continuing":false,"text":"sample"
    }))
    .unwrap();
    let target = ChatTarget {
        images: false,
        storage: ChatStorage {
            db: PathBuf::new(),
            owner: owner.into(),
        },
        binding: Binding {
            account: None,
            provider_id: "a".into(),
            revision: 1,
            context_window: None,
            profile: ChatProfile {
                credential_id: key.into(),
                base_url: "https://a.example".into(),
                model: "demo".into(),
                effort: None,
            },
        },
        key: zeroize::Zeroizing::new(Vec::new()),
    };
    (request, target)
}

#[test]
fn concurrent_requests_are_exclusive_per_chat_and_revoked_per_owner_and_key() {
    let state = ChatState::default();
    let register = |owner, key| {
        let (request, target) = fixture(owner, key);
        let (tx, rx) = oneshot::channel();
        assert!(state
            .reserve(&request, &target, &None, tx)
            .unwrap()
            .is_none());
        assert!(matches!(
            state.reserve(&request, &target, &None, oneshot::channel().0),
            Err(Error::Busy)
        ));
        assert_eq!(state.discard_idle(&request.chat_id), Err(Error::Busy));
        (request, rx)
    };
    let (a, mut first) = register("guest", "primary");
    let (b, mut spare) = register("guest", "spare");
    let (_, mut other) = register("someone", "primary");
    state.close(&a.chat_id, Some("old")).unwrap();
    state.expire(&a.chat_id, &a.request_id);
    state.revoke("guest", "b", None);
    assert!(first.try_recv().is_err());
    state.revoke("guest", "a", Some("primary"));
    assert_eq!(first.try_recv(), Ok(Error::Revoked));
    assert!(spare.try_recv().is_err());
    state.close(&a.chat_id, Some(&a.request_id)).unwrap();
    assert_eq!(
        state.slots.lock().unwrap()[&a.chat_id].cancelled,
        Some(Error::Revoked)
    );
    state.close(&b.chat_id, Some(&b.request_id)).unwrap();
    assert_eq!(spare.try_recv(), Ok(Error::Stopped));
    state.revoke("guest", "a", None);
    assert!(other.try_recv().is_err());
    state.revoke("someone", "a", None);
    assert_eq!(other.try_recv(), Ok(Error::Revoked));
}

#[test]
fn long_running_directory_registry_keeps_only_live_chat_locks() {
    let state = ChatState::default();
    let active = state.directory("active").unwrap().try_lock_owned().unwrap();
    for n in 0..10000 {
        let lock = state.directory(&n.to_string()).unwrap();
        assert!(lock.try_lock().is_ok());
        assert!(state.directory("active").unwrap().try_lock().is_err());
    }
    drop(active);
    let _again = state.directory("active").unwrap().try_lock_owned().unwrap();
    assert_eq!(state.directories.lock().unwrap().len(), 1);
}

#[test]
fn incomplete_negative_and_inconsistent_usage_is_unknown() {
    let sample = json!({"inputTokens":8,"cachedInputTokens":3,"outputTokens":5,"reasoningOutputTokens":2,"totalTokens":13});
    assert_eq!(Usage::reported(&sample).unwrap().total_tokens, 13);
    for (field, value) in [
        ("inputTokens", json!(-1)),
        ("totalTokens", json!(100)),
        ("outputTokens", json!(null)),
        ("cachedInputTokens", json!(9)),
        ("reasoningOutputTokens", json!(6)),
    ] {
        let mut bad = sample.clone();
        bad[field] = value;
        assert_eq!(Usage::reported(&bad), None);
    }
    assert!(Usage::reported(&json!({})).is_none());
}

#[test]
fn usage_requires_a_matching_increase_in_thread_total() {
    let mut meter = Meter::default();
    let sample = |total| {
        json!({
            "total":{"totalTokens":total},
            "last":{"inputTokens":8,"cachedInputTokens":3,"outputTokens":5,"reasoningOutputTokens":2,"totalTokens":13}
        })
    };
    meter.update(Some(0), &sample(13));
    assert_eq!(meter.last.unwrap().total_tokens, 13);
    meter.update(meter.cumulative, &sample(13));
    assert!(meter.last.is_none());
    meter.update(meter.cumulative, &sample(26));
    assert_eq!(meter.last.unwrap().total_tokens, 13);
    meter.update(None, &sample(26));
    assert!(meter.last.is_none());
}
