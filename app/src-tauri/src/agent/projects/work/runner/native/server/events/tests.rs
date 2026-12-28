use super::*;

fn event(id: &str, kind: &str, mut data: Value) -> Value {
    data["sessionID"] = json!("ses_a");
    json!({"id":id,"type":kind,"data":data})
}

fn answer(text: &str, finished: bool) -> Value {
    json!({"id":"msg_a","type":"assistant","time":{"completed":finished.then_some(1)},
        "content":[{"type":"reasoning","text":"internal"},{"type":"text","text":text}]})
}

#[test]
fn repeated_deltas_and_reconnect_history_make_one_text_receipt() {
    let mut receipt = Receipt::default();
    let delta = event(
        "evt_1",
        "session.text.delta",
        json!({"assistantMessageID":"msg_a","ordinal":1,"delta":"中文"}),
    );
    assert_eq!(receipt.apply("ses_other", &delta), Ok(Effect::Ignore));
    assert_eq!(receipt.apply("ses_a", &delta), Ok(Effect::Update));
    assert_eq!(receipt.apply("ses_a", &delta), Ok(Effect::Ignore));
    assert_eq!(receipt.items[0].output, "中文");
    let usage = TokenUsage {
        input: 8,
        output: 3,
        reasoning: 4,
    };
    receipt
        .snapshot(&[answer("中文", false)], &[], true, None, Some(usage))
        .unwrap();
    assert_eq!(receipt.items[0].status, "inProgress");
    assert_eq!(
        receipt.apply(
            "ses_a",
            &event(
                "evt_2",
                "session.usage.updated",
                json!({"tokens":{"input":1,"output":1,"reasoning":0}})
            )
        ),
        Ok(Effect::Ignore)
    );
    assert_eq!(receipt.usage, Some(usage));
    receipt
        .apply(
            "ses_a",
            &event(
                "evt_3",
                "session.text.delta",
                json!({"assistantMessageID":"msg_a","ordinal":1,"delta":"中文"}),
            ),
        )
        .unwrap();
    receipt
        .apply(
            "ses_a",
            &event(
                "evt_4",
                "session.text.ended",
                json!({"assistantMessageID":"msg_a","ordinal":1,"text":"中文完成"}),
            ),
        )
        .unwrap();
    assert_eq!(receipt.items.len(), 1);
    assert_eq!(receipt.items[0].output, "中文完成");
    let key = receipt.items[0].id.clone();
    receipt
        .snapshot(
            &[answer("中文完成", true)],
            &[],
            false,
            Some(Outcome::Succeeded),
            Some(usage),
        )
        .unwrap();
    assert_eq!(receipt.items[0].id, key);
    assert_eq!(receipt.finish().unwrap(), ["中文完成"]);
}

#[test]
fn shell_needs_exit_evidence_and_nonzero_exit_is_a_failed_item() {
    for (name, exit, verified) in [
        ("shell", Some(0), true),
        ("shell", Some(7), true),
        ("shell", None, false),
        ("unknown", Some(0), false),
    ] {
        let mut receipt = Receipt::default();
        let start = event(
            "evt_1",
            "session.tool.input.started",
            json!({"id":"call_a","name":name}),
        );
        receipt.apply("ses_a", &start).unwrap();
        let end = event(
            "evt_2",
            "session.tool.success",
            json!({"id":"call_a","metadata":{"exit":exit}}),
        );
        assert_eq!(receipt.apply("ses_a", &end), Ok(Effect::Refresh));
        receipt.tool(
            "call_a",
            name,
            "completed",
            &json!({"metadata":{"exit":exit}}),
        );
        assert_eq!(!receipt.unverified, verified);
        if let Some(item) = receipt.items.first() {
            assert_eq!(item.exit_code, exit);
            assert_eq!(
                item.status,
                if exit == Some(0) {
                    "completed"
                } else {
                    "failed"
                }
            );
        }
    }
}

#[test]
fn active_approval_compaction_failure_and_unknown_states_never_complete() {
    let usage = None;
    let pending = PermissionRequest {
        id: "permission_a".into(),
        session_id: "ses_a".into(),
        action: "shell".into(),
        resources: vec!["node fixture.cjs".into()],
    };
    let mut receipt = Receipt::default();
    let messages = [answer("done", true)];
    receipt
        .snapshot(
            &messages,
            &[pending],
            false,
            Some(Outcome::Succeeded),
            usage,
        )
        .unwrap();
    assert!(receipt.finish().is_err());
    assert_eq!(
        receipt.apply("ses_a", &event("evt_1", "permission.replied", json!({}))),
        Ok(Effect::Refresh)
    );
    receipt
        .snapshot(&messages, &[], true, Some(Outcome::Succeeded), usage)
        .unwrap();
    assert!(receipt.pending.is_empty());
    assert!(receipt.finish().is_err());
    receipt
        .snapshot(&messages, &[], false, Some(Outcome::Succeeded), usage)
        .unwrap();
    assert!(receipt.finish().is_ok());
    receipt
        .snapshot(
            &[
                answer("done", true),
                json!({"type":"compaction","status":"failed","summary":"private"}),
            ],
            &[],
            false,
            Some(Outcome::Succeeded),
            usage,
        )
        .unwrap();
    assert!(receipt.compaction_failed);
    assert!(receipt.finish().is_err());
    let mut receipt = Receipt::default();
    receipt
        .apply(
            "ses_a",
            &event(
                "evt_2",
                "session.status",
                json!({"status":{"type":"unknown"}}),
            ),
        )
        .unwrap();
    receipt
        .snapshot(&messages, &[], false, Some(Outcome::Succeeded), usage)
        .unwrap();
    assert!(receipt.unverified);
    assert!(receipt.finish().is_err());
}
