//! 远程结算只写入已结束时段，不能停止本机的检测、手动计时或暂停状态。
use super::*;
use serde_json::{json, Value};

pub(crate) fn read(db: &Connection, kind: &str, id: &str) -> Result<Value> {
    if kind == "earning" {
        let sql =
            format!("SELECT {ENTRY_COLUMNS},quick_preset_id FROM earnings_entries WHERE id=?1");
        let row = db
            .prepare_cached(&sql)?
            .query_row([id], |r| {
                Ok((read_entry(r)?, r.get::<_, Option<String>>(12)?))
            })
            .optional()?;
        let Some((entry, preset)) = row else {
            return Ok(Value::Null);
        };
        validate(&entry)?;
        let mut value = json!(entry);
        if let Some(key) = preset {
            value["presetId"] = json!(key)
        }
        return Ok(value);
    }
    let row = db
        .prepare_cached(
            "SELECT s.id,role_id,occurred_on,started_at,seconds,unit_coins,cost_coins,
 coalesce(m.automatic,0),coalesce(m.billing,1),m.last_seen FROM point_card_sessions s
 LEFT JOIN session_modes m USING(id) WHERE s.id=?1 AND seconds IS NOT NULL",
        )?
        .query_row([id], activity::read_session)
        .optional()?;
    if let Some(session) = &row {
        activity::validate_session(session, false)?;
    }
    Ok(json!(row))
}
pub(crate) fn write(db: &Connection, kind: &str, id: &str, data: &Value) -> Result<()> {
    if !valid_id(id) {
        return Err(LedgerError::InvalidInput);
    }
    let field = |key: &str| {
        data[key]
            .as_str()
            .filter(|v| valid_id(v))
            .ok_or(LedgerError::InvalidInput)
    };
    match kind {
        "role" => {
            if data.is_null() {
                let running: bool = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM point_card_sessions WHERE role_id=? AND seconds IS NULL)",
                    [id],
                    |r| r.get(0),
                )?;
                if running {
                    return Err(LedgerError::RoleActive);
                }
                db.execute("DELETE FROM point_card_roles WHERE id=?1", [id])?;
            } else {
                let name = data["name"]
                    .as_str()
                    .filter(|n| valid_name(n))
                    .ok_or(LedgerError::InvalidInput)?;
                db.execute(
                    "INSERT INTO point_card_roles VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET name=excluded.name",
                    params![id, name],
                )?;
            }
        }
        "link" => {
            db.execute("DELETE FROM point_card_role_links WHERE role_id=?1", [id])?;
            if !data.is_null() {
                db.execute(
                    "INSERT INTO point_card_role_links VALUES(?1,?2)",
                    params![id, field("characterId")?],
                )?;
            }
        }
        "card" => {
            let price = data["unitCoins"]
                .as_i64()
                .filter(|v| (1..=1_000_000_000).contains(v))
                .ok_or(LedgerError::InvalidInput)?;
            db.execute("UPDATE point_card_settings SET unit_coins=?1", [price])?;
        }
        "preset" => {
            if data.is_null() {
                db.execute("DELETE FROM quick_items WHERE id=?1", [id])?;
            } else {
                activity::upsert_item(
                    db,
                    &serde_json::from_value(data.clone()).map_err(|_| LedgerError::InvalidInput)?,
                )?;
            }
        }
        "earning" => {
            db.execute("DELETE FROM earnings_entries WHERE id=?1", [id])?;
            if !data.is_null() {
                let mut value = data.clone();
                let preset = value
                    .as_object_mut()
                    .ok_or(LedgerError::InvalidInput)?
                    .remove("presetId");
                let entry: Entry =
                    serde_json::from_value(value).map_err(|_| LedgerError::InvalidInput)?;
                validate(&entry)?;
                if entry.id != id
                    || preset.is_some() && (entry.quick.is_none() || field("presetId").is_err())
                {
                    return Err(LedgerError::InvalidInput);
                }
                insert_entry(db, &entry, preset.as_ref().and_then(Value::as_str))?;
            }
        }
        "timer" => {
            if data.is_null() {
                db.execute("DELETE FROM fantasy_timers WHERE role_id=?1", [id])?;
            } else {
                if field("roleId")? != id
                    || !valid_day(data["occurredOn"].as_str().unwrap_or(""))
                    || field("id").is_err()
                    || field("device").is_err()
                    || data["startedAt"].as_u64().is_none()
                    || !data["unitCoins"]
                        .as_i64()
                        .is_some_and(|v| (1..=1_000_000_000).contains(&v))
                    || !data["unbilled"].is_boolean()
                {
                    return Err(LedgerError::InvalidInput);
                }
                db.execute("INSERT INTO fantasy_timers VALUES(?1,?2) ON CONFLICT(role_id) DO UPDATE SET payload=excluded.payload",params![id,data.to_string()])?;
            }
        }
        "session" => {
            if db.query_row(
                "SELECT EXISTS(SELECT 1 FROM point_card_sessions WHERE id=? AND seconds IS NULL)",
                [id],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(LedgerError::RoleActive);
            }
            db.execute("DELETE FROM point_card_sessions WHERE id=?1", [id])?;
            if !data.is_null() {
                if data["seconds"].as_u64().is_none() || field("id")? != id {
                    return Err(LedgerError::InvalidInput);
                }
                let session =
                    serde_json::from_value(data.clone()).map_err(|_| LedgerError::InvalidInput)?;
                activity::validate_session(&session, false)?;
                activity::insert_stored_session(db, &session)?;
            }
        }
        _ => return Err(LedgerError::InvalidInput),
    }
    Ok(())
}
