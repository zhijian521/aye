//! 仅在库的单件资产。穿戴后的内容归角色档案，卖出后归成交流水。
use super::*;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
enum Group {
    Equipment,
    Pets,
}

impl Group {
    fn rows(self, draft: &CharacterDraft) -> &[Asset] {
        match self {
            Self::Equipment => &draft.equipment,
            Self::Pets => &draft.pets,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Item {
    pub(crate) id: String,
    revision: u32,
    group: Group,
    server: String,
    asset: Asset,
}

impl Item {
    pub(crate) fn identity(&self) -> &str {
        self.asset.asset_id.as_deref().unwrap_or(&self.id)
    }

    pub(crate) fn valid(&self) -> bool {
        valid_id(&self.id)
            && self.revision > 0
            && label(&self.server, false)
            && valid_asset(&self.asset)
            && match self.group {
                Group::Equipment => {
                    self.asset.slot.is_some()
                        && self.asset.portrait.is_none()
                        && self.asset.skills.is_empty()
                }
                Group::Pets => self.asset.slot.is_none(),
            }
    }

    pub(crate) fn matches_sale(&self, name: &str, category: &str) -> bool {
        self.valid()
            && self.asset.name == name
            && category
                == match self.group {
                    Group::Equipment => "装备交易",
                    Group::Pets => "召唤兽交易",
                }
    }

    pub(crate) fn next_revision(&self) -> Option<Self> {
        Some(Self {
            revision: self.revision.checked_add(1)?,
            ..self.clone()
        })
    }
}

fn read(db: &Connection, id: &str) -> Result<Option<Item>> {
    let payload: Option<String> = db
        .query_row(
            "SELECT payload FROM warehouse_assets WHERE id=?1 AND payload IS NOT NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    payload
        .map(|text| serde_json::from_str(&text).map_err(|_| CharacterError::StorageUnavailable))
        .transpose()
}

fn list(db: &Connection) -> Result<Vec<Item>> {
    let mut stmt = db.prepare(
        "SELECT id,payload FROM warehouse_assets WHERE payload IS NOT NULL ORDER BY rowid DESC",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    rows.map(|row| {
        let (id, raw) = row?;
        serde_json::from_str::<Item>(&raw)
            .ok()
            .filter(|item| item.id == id && item.valid())
            .ok_or(CharacterError::StorageUnavailable)
    })
    .collect()
}

fn put(db: &Connection, item: &Item) -> Result<()> {
    if !item.valid() {
        return Err(CharacterError::InvalidInput);
    }
    let raw = serde_json::to_string(item).map_err(|_| CharacterError::InvalidInput)?;
    // 已取走的编号保留空占位，延迟到达的首次入仓重试不能复活它。
    if db.execute("INSERT INTO warehouse_assets (id,payload) VALUES (?1,?2)
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE warehouse_assets.payload IS NOT NULL", params![item.id, raw])? == 0 {
        return Err(CharacterError::RevisionConflict);
    }
    Ok(())
}

fn change(db: &mut Connection, items: &[Item], remove: bool) -> Result<()> {
    if !(1..=2).contains(&items.len())
        || (items.len() == 2 && (remove || items[0].id == items[1].id))
    {
        return Err(CharacterError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    for item in items {
        let before = read(&tx, &item.id)?;
        if remove {
            if before.as_ref() != Some(item) {
                return Err(CharacterError::RevisionConflict);
            }
            tx.execute(
                "UPDATE warehouse_assets SET payload=NULL WHERE id=?1",
                [&item.id],
            )?;
        } else if before.as_ref() != Some(item) {
            if before
                .as_ref()
                .map_or(item.revision != 1 || item.asset.asset_id.is_some(), |old| {
                    old.group != item.group
                        || old.identity() != item.identity()
                        || old.revision.checked_add(1) != Some(item.revision)
                })
            {
                return Err(CharacterError::RevisionConflict);
            }
            put(&tx, item)?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Position {
    group: Group,
    index: usize,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Take {
    id: String,
    revision: u32,
    target: Position,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Transfers {
    take: Vec<Take>,
    put: Vec<Position>,
}

// 格子下标以来源角色版本为准。取件用库存版本，退回从旧档案读取，避免同名串件。
pub(super) fn transfer(
    db: &Connection,
    before: Option<&CharacterDraft>,
    after: &CharacterDraft,
    moves: Transfers,
) -> Result<()> {
    let mut seen = HashSet::new();
    for item in moves.take {
        let Position { group, index } = item.target;
        let source = read(db, &item.id)?.ok_or(CharacterError::RevisionConflict)?;
        if source.revision != item.revision || source.group != group {
            return Err(CharacterError::RevisionConflict);
        }
        if !seen.insert((group, index))
            || group.rows(after).get(index).is_none_or(|asset| {
                asset.slot != source.asset.slot
                    || asset.asset_id.as_deref() != Some(source.identity())
            })
        {
            return Err(CharacterError::InvalidInput);
        }
        db.execute(
            "UPDATE warehouse_assets SET payload=NULL WHERE id=?1",
            [item.id],
        )?;
    }
    seen.clear();
    for Position { group, index } in moves.put {
        let old = before.ok_or(CharacterError::InvalidInput)?;
        let asset = group
            .rows(old)
            .get(index)
            .ok_or(CharacterError::InvalidInput)?;
        if !seen.insert((group, index)) {
            return Err(CharacterError::InvalidInput);
        }
        return_item(db, old, group, asset)?;
    }
    Ok(())
}

fn return_item(db: &Connection, old: &CharacterDraft, group: Group, asset: &Asset) -> Result<()> {
    put(
        db,
        &Item {
            id: db.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?,
            revision: 1,
            group,
            server: old.server.clone(),
            asset: asset.clone(),
        },
    )
}

pub(super) fn return_all(db: &Connection, draft: &CharacterDraft) -> Result<()> {
    for asset in &draft.pets {
        return_item(db, draft, Group::Pets, asset)?;
    }
    for asset in draft.equipment.iter().filter(|item| item.slot.is_some()) {
        return_item(db, draft, Group::Equipment, asset)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn list_warehouse_assets(app: AppHandle, lease: String) -> Result<Vec<Item>> {
    with_db(app, lease, |db| list(db)).await
}

#[tauri::command]
pub async fn change_warehouse_assets(
    app: AppHandle,
    lease: String,
    items: Vec<Item>,
    remove: bool,
) -> Result<()> {
    with_db(app, lease, move |db| change(db, &items, remove)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ring(id: &str) -> Item {
        serde_json::from_value(json!({
            "id":id, "revision":1, "server":"大雁塔", "group":"equipment",
            "asset":{"slot":"ring","name":"芙蓉戒","details":"伤害：+8","level":80}
        }))
        .unwrap()
    }

    #[test]
    fn warehouse_duplicate_names_pair_rollback_and_stale_edits() {
        let path =
            std::env::temp_dir().join(format!("aye-warehouse-{}.sqlite3", std::process::id()));
        drop(open(&path).unwrap());
        let mut db = open(&path).unwrap();
        let first = ring("one");
        let mut invalid = ring("two");
        invalid.asset.level = Some(201);
        assert_eq!(
            change(&mut db, &[first.clone(), invalid], false),
            Err(CharacterError::InvalidInput)
        );
        assert!(list(&db).unwrap().is_empty());
        let pair = [first.clone(), ring("two")];
        change(&mut db, &pair, false).unwrap();
        change(&mut db, &pair, false).unwrap();
        assert_eq!(list(&db).unwrap().len(), 2);
        let mut edited = first.next_revision().unwrap();
        edited.asset.details = "精炼：3".into();
        change(&mut db, &[edited.clone()], false).unwrap();
        assert_eq!(
            change(&mut db, &[first.clone()], true),
            Err(CharacterError::RevisionConflict)
        );
        assert_eq!(read(&db, "one").unwrap(), Some(edited.clone()));
        change(&mut db, &[edited], true).unwrap();
        assert_eq!(
            change(&mut db, &[first], false),
            Err(CharacterError::RevisionConflict)
        );
        drop(db);
        assert_eq!(list(&open(&path).unwrap()).unwrap(), vec![ring("two")]);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn warehouse_character_swap_cannot_repeat_or_partially_apply() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut draft: CharacterDraft = serde_json::from_value(json!({
            "id":"hero","name":"远山","school":"龙宫","server":"大雁塔","level":129,"metrics":[],
            "equipment":[{"name":"芙蓉戒","details":"伤害：+1","slot":"ring"}],"pets":[]
        }))
        .unwrap();
        save(&mut db, draft.clone(), 0).unwrap();
        let piece = ring("spare");
        change(&mut db, &[piece.clone()], false).unwrap();
        draft.equipment[0] = piece.asset.clone();
        draft.equipment[0].asset_id = Some(piece.id.clone());
        let swap = |id: &str, index| {
            Some(
                serde_json::from_value(json!({
                    "take":[{"id":id,"revision":1,"target":{"group":"equipment","index":0}}],
                    "put":[{"group":"equipment","index":index}]
                }))
                .unwrap(),
            )
        };
        assert_eq!(
            save_with_warehouse(&mut db, draft.clone(), 1, swap("spare", 9)),
            Err(CharacterError::InvalidInput)
        );
        assert_eq!(list(&db).unwrap(), vec![piece]);
        let saved = save_with_warehouse(&mut db, draft.clone(), 1, swap("spare", 0)).unwrap();
        assert_eq!(
            save_with_warehouse(&mut db, draft.clone(), 1, swap("spare", 0)).unwrap(),
            saved
        );
        let same_stats = ring("another");
        change(&mut db, std::slice::from_ref(&same_stats), false).unwrap();
        assert_eq!(
            save_with_warehouse(&mut db, draft.clone(), 1, swap("another", 0)),
            Err(CharacterError::RevisionConflict)
        );
        assert_eq!(read(&db, "another").unwrap(), Some(same_stats));
        draft.id = "other".into();
        assert_eq!(
            save_with_warehouse(&mut db, draft, 0, swap("spare", 0)),
            Err(CharacterError::RevisionConflict)
        );
        let remaining = list(&db).unwrap();
        assert_eq!(remaining.len(), 2);
        assert_eq!(remaining[1].asset.details, "伤害：+1");
        return_all(&db, &saved.draft).unwrap();
        let returned = list(&db).unwrap().remove(0);
        assert_ne!(returned.id, "spare");
        assert_eq!(returned.identity(), "spare");
    }
}
