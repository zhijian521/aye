//! 仅把基线相同、互不重叠的档案编辑变为下一次本机修改。
//! 出入仓、成交、删除和连续多版分叉交给冲突处理，禁止逐字段猜测。
use super::*;
use std::collections::BTreeSet;

fn field<'a>(
    prior: Option<&'a Value>,
    local: Option<&'a Value>,
    cloud: Option<&'a Value>,
) -> Result<Option<&'a Value>> {
    if local == prior || local == cloud {
        Ok(cloud)
    } else if cloud == prior {
        Ok(local)
    } else {
        Err(BackupError::DataChanged)
    }
}

fn metrics(value: &Value) -> Result<HashMap<(String, String), Value>> {
    let mut map = HashMap::new();
    for v in value.as_array().ok_or(BackupError::InvalidBackup)? {
        let key = (v["group"].to_string(), v["name"].to_string());
        if map.insert(key, v.clone()).is_some() {
            return Err(BackupError::InvalidBackup);
        }
    }
    Ok(map)
}
fn merge_draft(prior: &Value, local: &Value, cloud: &Value) -> Result<Value> {
    let draft = |value: &Value| {
        value["draft"]
            .as_object()
            .cloned()
            .ok_or(BackupError::DataChanged)
    };
    let (a, b, c) = (draft(prior)?, draft(local)?, draft(cloud)?);
    let mut merged = serde_json::Map::new();
    for key in a
        .keys()
        .chain(b.keys())
        .chain(c.keys())
        .collect::<BTreeSet<_>>()
    {
        if matches!(key.as_str(), "equipment" | "pets") && a.get(key) != b.get(key) {
            return Err(BackupError::DataChanged);
        }
        if key == "metrics" && a.get(key) != b.get(key) && a.get(key) != c.get(key) {
            let (old, left, right) = (metrics(&a[key])?, metrics(&b[key])?, metrics(&c[key])?);
            let mut rows = Vec::new();
            for k in old
                .keys()
                .chain(left.keys())
                .chain(right.keys())
                .collect::<BTreeSet<_>>()
            {
                if let Some(value) = field(old.get(k), left.get(k), right.get(k))? {
                    rows.push(value.clone());
                }
            }
            merged.insert(key.clone(), Value::Array(rows));
        } else if let Some(value) = field(a.get(key), b.get(key), c.get(key))? {
            merged.insert(key.clone(), value.clone());
        }
    }
    Ok(Value::Object(merged))
}
pub(super) fn profiles(db: &Connection, changes: &[Change]) -> Result<HashMap<String, Value>> {
    let mut result = HashMap::new();
    for change in changes
        .iter()
        .filter(|c| c.kind == "profile" && c.base > 0 && !c.value.is_null())
    {
        let local = find("profile")?.current(db, &change.id)?;
        let (_, prior) = base(db, "profile", &change.id)?;
        if local == prior || local == change.value {
            continue;
        }
        let revision = prior["revision"].as_u64().ok_or(BackupError::DataChanged)? + 1;
        if local["revision"] != revision
            || change.value["revision"] != revision
            || revision >= u32::MAX as u64
        {
            return Err(BackupError::DataChanged);
        }
        let history_id = format!("{}:{revision}", change.id);
        if !changes
            .iter()
            .any(|c| c.kind == "history" && c.id == history_id && c.value == change.value)
            || find("history")?.current(db, &history_id)? != local
        {
            return Err(BackupError::DataChanged);
        }
        let draft = merge_draft(&prior, &local, &change.value)?;
        let next = if draft == change.value["draft"] {
            Value::Null
        } else {
            let saved_at: String =
                db.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| {
                    r.get(0)
                })?;
            json!({"revision":revision+1,"savedAt":saved_at,"draft":draft})
        };
        result.insert(change.id.clone(), next);
    }
    Ok(result)
}

pub(super) fn reapply(db: &Connection, rebased: HashMap<String, Value>) -> Result<()> {
    for (id, value) in rebased {
        if value.is_null() {
            continue;
        }
        find("profile")?.write(db, &id, &value)?;
        find("history")?.write(db, &format!("{id}:{}", value["revision"]), &value)?;
    }
    Ok(())
}
