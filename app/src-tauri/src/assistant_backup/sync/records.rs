//! 双向转换只接受明确登记的业务表。窗口检测、截图、暂停及运行中的计时始终属于本机。
use super::*;
use serde::de::DeserializeOwned;

pub(super) struct Table {
    pub schema: &'static str,
    pub table: &'static str,
    pub kind: &'static str,
    pub key: &'static str,
    read: &'static str,
}

const fn table(
    schema: &'static str,
    table: &'static str,
    kind: &'static str,
    key: &'static str,
    read: &'static str,
) -> Table {
    Table {
        schema,
        table,
        kind,
        key,
        read,
    }
}
const PROFILE: &str = "json_object('draft',json(draft),'revision',revision,'savedAt',saved_at)";
// 父记录在前。主键由固定表达式生成，列名不能来自网络。
pub(super) const TABLES: &[Table] = &[
    table("main", "character_profiles", "profile", "@id", PROFILE),
    table(
        "main",
        "character_history",
        "history",
        "@id||':'||@revision",
        PROFILE,
    ),
    table("main", "character_order", "order", "@id", "payload"),
    table("main", "goals", "goal", "@id", "draft"),
    table(
        "main",
        "goal_adjustments",
        "adjustment",
        "@goal_id||':'||@id",
        "json_set(payload,'$.goalId',goal_id)",
    ),
    table("main", "warehouse_assets", "warehouse", "@id", "payload"),
    table("economy", "market_items", "item", "@id", "payload"),
    table("economy", "price_points", "price", "@id", "payload"),
    table(
        "economy",
        "stock",
        "stock",
        "@id",
        "json_object('id',id,'name',name,'category',category,'quantity',quantity,'owner',owner)",
    ),
    table("economy", "stock_changes", "movement", "@id", "payload"),
    table("economy", "account_entries", "account", "@id", "payload"),
    table(
        "ledger",
        "point_card_roles",
        "role",
        "@id",
        "json_object('id',id,'name',name)",
    ),
    table(
        "ledger",
        "point_card_role_links",
        "link",
        "@role_id",
        "json_object('roleId',role_id,'characterId',character_id)",
    ),
    table(
        "ledger",
        "quick_items",
        "preset",
        "@id",
        "json_object('id',id,'name',name,'unitCoins',unit_coins)",
    ),
    table(
        "ledger",
        "point_card_settings",
        "card",
        "'price'",
        "json_object('unitCoins',unit_coins)",
    ),
    table("ledger", "earnings_entries", "earning", "@id", ""),
    table("ledger","fantasy_timers","timer","@role_id","coalesce(payload,(
        SELECT json_object('roleId',s.role_id,'id',s.id,'startedAt',started_at,'occurredOn',occurred_on,'device',(SELECT device FROM fantasy_device),'unitCoins',unit_coins,'unbilled',json(iif(coalesce(m.billing,1),'false','true')))
        FROM ledger.point_card_sessions s LEFT JOIN ledger.session_modes m USING(id)
        WHERE s.role_id=fantasy_timers.role_id AND seconds IS NULL))"),
    table("ledger", "point_card_sessions", "session", "@id", ""),
];

pub(super) fn find(kind: &str) -> Result<&'static Table> {
    TABLES
        .iter()
        .find(|t| t.kind == kind)
        .ok_or(BackupError::InvalidBackup)
}

impl Table {
    pub fn current(&self, db: &Connection, id: &str) -> Result<Value> {
        if matches!(self.kind, "earning" | "session") {
            return earnings::sync::read(db, self.kind, id).map_err(|_| BackupError::InvalidBackup);
        }
        let sql = format!(
            "SELECT {} FROM {}.{} WHERE {}=?1",
            self.read,
            self.schema,
            self.table,
            self.key.replace('@', "")
        );
        let raw = db
            .prepare_cached(&sql)?
            .query_row([id], |r| r.get::<_, Option<String>>(0))
            .optional()?
            .flatten();
        match raw {
            Some(raw) => serde_json::from_str(&raw).map_err(|_| BackupError::InvalidBackup),
            None => Ok(Value::Null),
        }
    }
    pub fn write(&self, db: &Connection, id: &str, v: &Value) -> Result<()> {
        if id.is_empty() || id.len() > 2048 || (!v.is_null() && !v.is_object()) {
            return Err(BackupError::InvalidBackup);
        }
        if matches!(self.schema, "ledger") {
            return earnings::sync::write(db, self.kind, id, v)
                .map_err(|_| BackupError::InvalidBackup);
        }
        if v.is_null() {
            if self.kind == "warehouse" {
                db.execute("UPDATE warehouse_assets SET payload=NULL WHERE id=?1", [id])?;
            } else {
                db.execute(
                    &format!(
                        "DELETE FROM {}.{} WHERE {}=?1",
                        self.schema,
                        self.table,
                        self.key.replace('@', "")
                    ),
                    [id],
                )?;
            }
            return Ok(());
        }
        let field = |name: &str| v[name].as_str().ok_or(BackupError::InvalidBackup);
        match self.kind {
            "order"=>{
                if id!="roster"{return Err(BackupError::InvalidBackup)}
                let ids:Vec<String>=serde_json::from_value(v["ids"].clone()).map_err(|_|BackupError::InvalidBackup)?;
                characters::store_order(db,&ids).map_err(|_|BackupError::InvalidBackup)?;
            }
            "profile" | "history" => {
                let draft = encode::<characters::CharacterDraft>(&v["draft"])?;
                let key = v["draft"]["id"].as_str().ok_or(BackupError::InvalidBackup)?;
                let rev = v["revision"].as_u64().ok_or(BackupError::InvalidBackup)?;
                let saved = field("savedAt")?;
                let sql = if self.kind == "profile" {
                    "INSERT INTO character_profiles(id,revision,saved_at,draft) VALUES(?1,?2,?3,?4)
 ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,
 saved_at=excluded.saved_at,draft=excluded.draft,last_transfer=NULL"
                } else {
                    "INSERT INTO character_history VALUES(?1,?2,?3,?4)
 ON CONFLICT(id,revision) DO UPDATE SET saved_at=excluded.saved_at,draft=excluded.draft"
                };
                insert(db, sql, params![key, rev, saved, draft])?
            }
            "goal" => insert(
                db,
                "INSERT INTO goals VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET draft=excluded.draft",
                params![id, encode::<characters::goals::GoalDraft>(v)?],
            )?,
            "adjustment" => {
                let mut data = v.clone();
                data.as_object_mut().unwrap().remove("goalId");
                insert(
                    db,
                    "INSERT INTO goal_adjustments(goal_id,id,payload) VALUES(?1,?2,?3)
 ON CONFLICT(goal_id,id) DO UPDATE SET payload=excluded.payload",
                    params![field("goalId")?, field("id")?, encode::<characters::goals::Adjustment>(&data)?],
                )?
            }
            "warehouse" => {
                let item = serde_json::from_value::<characters::warehouse::Item>(v.clone()).map_err(|_| BackupError::InvalidBackup)?;
                if !item.valid() || item.id != id {
                    return Err(BackupError::InvalidBackup);
                }
                insert(
                    db,
                    "INSERT INTO warehouse_assets VALUES(?1,?2)
 ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
                    params![id, encode::<characters::warehouse::Item>(v)?],
                )?
            }
            "stock" => insert(
                db,
                "INSERT INTO economy.stock VALUES(?1,?2,?3,?4,?5)
 ON CONFLICT(id) DO UPDATE SET name=excluded.name, category=excluded.category,
 quantity=excluded.quantity,
 owner=excluded.owner",
                params![
                    id,
                    field("name")?,
                    field("category")?,
                    v["quantity"].as_i64().ok_or(BackupError::InvalidBackup)?,
                    field("owner")?
                ],
            )?,
            "account" | "price" => {
                let text = if self.kind == "account" {
                    encode::<economy::AccountEntry>(v)?
                } else {
                    encode::<economy::PricePoint>(v)?
                };
                insert(
                    db,
                    &format!(
                        "INSERT INTO economy.{} VALUES(?1,?2,?3)
 ON CONFLICT(id) DO UPDATE SET day=excluded.day,payload=excluded.payload",
                        self.table
                    ),
                    params![id, field("day")?, text],
                )?
            }
            "movement" | "item" => {
                let text = if self.kind == "movement" {
                    encode::<economy::StockChange>(v)?
                } else {
                    let item = serde_json::from_value::<economy::MarketItem>(v.clone()).map_err(|_| BackupError::InvalidBackup)?;
                    if item.key().as_deref() != Some(id) {
                        return Err(BackupError::InvalidBackup);
                    }
                    encode::<economy::MarketItem>(v)?
                };
                insert(
                    db,
                    &format!(
                        "INSERT INTO economy.{} VALUES(?1,?2)
 ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
                        self.table
                    ),
                    params![id, text],
                )?
            }
            _ => return Err(BackupError::InvalidBackup),
        }
        Ok(())
    }
}

// 落库时使用业务类型的字段顺序，原生仓库销售和重试会精确比较存储的 JSON。
fn encode<T: DeserializeOwned + Serialize>(value: &Value) -> Result<String> {
    serde_json::from_value::<T>(value.clone())
        .and_then(|v| serde_json::to_string(&v))
        .map_err(|_| BackupError::InvalidBackup)
}
