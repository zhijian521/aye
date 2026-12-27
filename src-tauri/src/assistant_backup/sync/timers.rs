//! 运行中的时段只在本机计费。远端占用使用角色键，接管以旧时段编号作条件。
use super::*;

pub(super) fn install(db: &Connection) -> Result<bool> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='fantasy_device')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        return Ok(false);
    }
    db.execute_batch("CREATE TABLE fantasy_device(device TEXT PRIMARY KEY);
        INSERT INTO fantasy_device VALUES(lower(hex(randomblob(16))));
        INSERT INTO ledger.fantasy_timers(role_id) SELECT role_id FROM ledger.point_card_sessions WHERE seconds IS NULL;
        CREATE TRIGGER ledger.timer_start AFTER INSERT ON point_card_sessions WHEN NEW.seconds IS NULL
        BEGIN INSERT INTO fantasy_timers(role_id) VALUES(NEW.role_id); END;
        CREATE TRIGGER ledger.timer_finish AFTER UPDATE OF seconds ON point_card_sessions WHEN OLD.seconds IS NULL AND NEW.seconds IS NOT NULL
        BEGIN DELETE FROM fantasy_timers WHERE role_id=OLD.role_id AND payload IS NULL; END;
        CREATE TRIGGER ledger.timer_clear AFTER DELETE ON point_card_sessions WHEN OLD.seconds IS NULL
        BEGIN DELETE FROM fantasy_timers WHERE role_id=OLD.role_id AND payload IS NULL; END;")?;
    Ok(true)
}
pub(super) fn device(db: &Connection) -> Result<String> {
    Ok(db.query_row("SELECT device FROM fantasy_device", [], |r| r.get(0))?)
}

pub(super) fn takeover(db: &Connection, role: &str, expected: &str) -> Result<()> {
    let old = find("timer")?.current(db, role)?;
    if old["id"] != expected || old["device"] == device(db)? || base(db, "timer", role)?.1 != old {
        return Err(BackupError::DataChanged);
    }
    let (now, day): (i64, String) = db.query_row(
        "SELECT CAST((julianday('now')-2440587.5)*86400000 AS INTEGER),date('now','localtime')",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let start = old["startedAt"]
        .as_i64()
        .ok_or(BackupError::InvalidBackup)?;
    if now < start {
        return Err(BackupError::DataChanged);
    }
    let seconds = (now - start) / 1000;
    let price = old["unitCoins"]
        .as_i64()
        .ok_or(BackupError::InvalidBackup)?;
    let unbilled = old["unbilled"]
        .as_bool()
        .ok_or(BackupError::InvalidBackup)?;
    let cost = earnings::activity::cost(seconds, price, !unbilled)
        .map_err(|_| BackupError::InvalidBackup)?;
    let mut closed = json!({"id":expected,"roleId":role,"startedAt":start,"occurredOn":old["occurredOn"],"seconds":seconds,"unitCoins":price,
        "costCoins":cost});
    if unbilled {
        closed["unbilled"] = json!(true);
    }
    if !find("session")?.current(db, expected)?.is_null() {
        return Err(BackupError::DataChanged);
    }
    find("session")?.write(db, expected, &closed)?;
    find("timer")?.write(db, role, &Value::Null)?;
    let id = uuid::Uuid::new_v4().to_string();
    db.execute("INSERT INTO ledger.point_card_sessions SELECT ?1,?2,?3,?4,NULL,unit_coins,NULL FROM ledger.point_card_settings",params![id,role,day,now])?;
    db.execute(
        "INSERT INTO ledger.session_modes SELECT ?1,0,billing,NULL FROM ledger.ledger_timing",
        [id],
    )?;
    Ok(())
}

// 只有与旧占用完全匹配的结算，才可在同一事务中结束本机活动时段。
pub(super) fn release(db: &Connection, apply: &[&Change]) -> Result<()> {
    for change in apply.iter().filter(|c| c.kind == "timer") {
        let old = find("timer")?.current(db, &change.id)?;
        if old.is_null() || old["device"] != device(db)? {
            continue;
        }
        let closed = apply
            .iter()
            .find(|c| c.kind == "session" && old["id"] == c.id && !c.value.is_null())
            .ok_or(BackupError::DataChanged)?;
        if ["roleId", "occurredOn", "startedAt", "unitCoins"]
            .iter()
            .any(|k| old[*k] != closed.value[*k])
            || old["unbilled"] != (closed.value["unbilled"] == true)
        {
            return Err(BackupError::DataChanged);
        }
        db.execute(
            "DELETE FROM ledger.point_card_sessions WHERE id=? AND seconds IS NULL",
            [&closed.id],
        )?;
        db.execute("INSERT OR REPLACE INTO ledger.timer_pauses(role_id,last_seen) SELECT ?1,unixepoch()*1000 WHERE (SELECT automatic FROM ledger.ledger_timing)=1",[&change.id])?;
    }
    Ok(())
}
