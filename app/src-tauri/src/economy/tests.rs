// 经营库、账目、行情与库存的存储规则。模块入口与辅助函数来自 economy.rs。
use super::*;
use std::fs;

#[test]
fn warehouse_sale_uses_the_exact_snapshot_and_void_returns_one_item() {
    let mut db = open(Path::new(":memory:")).unwrap();
    db.execute_batch(
        "ATTACH DATABASE ':memory:' AS roster;
        CREATE TABLE roster.warehouse_assets(id TEXT PRIMARY KEY NOT NULL,payload TEXT) STRICT;",
    )
    .unwrap();
    let mut sale:AccountEntry=serde_json::from_value(serde_json::json!({
        "id":"sale","day":"2026-12-27","name":"归岚","category":"召唤兽交易","currency":"cny","direction":"income",
        "amount":10000,"fee":500,"channel":"藏宝阁","note":"",
        "warehouse":{"id":"fox","revision":2,"group":"pets","server":"大雁塔",
            "asset":{"name":"归岚","details":"成长：1.202","skills":["必杀"]}}
    })).unwrap();
    let item = sale.warehouse.as_ref().unwrap().clone();
    let raw = encode(&item).unwrap();
    let stored = |db: &Connection| {
        db.query_row(
            "SELECT payload FROM roster.warehouse_assets WHERE id='fox'",
            [],
            |r| r.get::<_, Option<String>>(0),
        )
        .unwrap()
    };
    db.execute(
        "INSERT INTO roster.warehouse_assets VALUES('fox',?1)",
        [&raw],
    )
    .unwrap();
    sale.warehouse = item.next_revision();
    assert_eq!(record(&mut db, &sale, None), Err(EconomyError::Conflict));
    sale.warehouse = Some(item.clone());
    db.execute_batch("CREATE TRIGGER block BEFORE INSERT ON account_entries BEGIN SELECT RAISE(ABORT,'stop'); END;").unwrap();
    assert_eq!(
        record(&mut db, &sale, None),
        Err(EconomyError::StorageUnavailable)
    );
    assert_eq!(stored(&db), Some(raw));
    db.execute_batch("DROP TRIGGER block;").unwrap();
    record(&mut db, &sale, None).unwrap();
    record(&mut db, &sale, None).unwrap();
    assert_eq!(stored(&db), None);
    sale.id = "duplicate".into();
    assert_eq!(record(&mut db, &sale, None), Err(EconomyError::Conflict));
    sale.id = "sale".into();
    let original = encode(&sale).unwrap();
    sale.voided = true;
    sale.revision = 1;
    correct_account(&mut db, serde_json::from_str(&original).unwrap(), sale).unwrap();
    assert_eq!(
        stored(&db),
        Some(encode(&item.next_revision().unwrap()).unwrap())
    );
}

#[test]
fn market_items_survive_reopen_and_fixed_price_conflicts_rollback() {
    let dir = std::env::temp_dir().join(format!("aye-market-test-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("economy.sqlite3");
    drop(open(&path).unwrap());
    let mut item = MarketItem {
        name: "120级珍珠".into(),
        category: "材料".into(),
        server: "A".into(),
        currency: Currency::Coin,
        icon_id: "catalog-104".into(),
    };
    let mut quote = PricePoint {
        id: "q1".into(),
        name: item.name.clone(),
        category: item.category.clone(),
        server: "A".into(),
        currency: Currency::Coin,
        amount: 46000,
        day: "2026-12-20".into(),
        time: Some("09:20".into()),
        note: String::new(),
    };
    let fixed = FixedPrice {
        id: "pearl".into(),
        previous: None,
    };
    for _ in 0..2 {
        record_price(&mut open(&path).unwrap(), &quote, Some(&item), Some(&fixed)).unwrap();
    }
    quote.id = "q2".into();
    quote.amount = 42000;
    quote.server = "B".into();
    item.server = "B".into();
    let mut db = open(&path).unwrap();
    assert_eq!(
        record_price(&mut db, &quote, Some(&item), Some(&fixed)),
        Err(EconomyError::Conflict)
    );
    for table in ["market_items", "price_points"] {
        assert_eq!(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    let stored: Vec<MarketItem> = payloads(&db, "SELECT payload FROM market_items", []).unwrap();
    assert_eq!(stored[0].icon_id, "catalog-104");
    assert_eq!(
        save_item(&db, &stored[0], Some(&stored[0]), true),
        Err(EconomyError::Conflict)
    );
    item.icon_id = "../invalid".into();
    assert!(item.key().is_none());
    drop(db);
    fs::remove_file(path).unwrap();
    fs::remove_file(dir.join("earnings.sqlite3")).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn price_corrections_update_one_quote_without_losing_a_concurrent_change() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let original = PricePoint {
        id: "quote".into(),
        day: "2024-02-28".into(),
        name: "宝石".into(),
        category: "材料".into(),
        currency: Currency::Coin,
        amount: 10,
        server: "未标注服务器".into(),
        note: "".into(),
        time: None,
    };
    assert_eq!(
        record_price(&mut db, &original, None, None),
        Err(EconomyError::Conflict)
    );
    let item = MarketItem {
        name: original.name.clone(),
        category: original.category.clone(),
        currency: Currency::Coin,
        server: original.server.clone(),
        icon_id: String::new(),
    };
    save_item(&db, &item, None, false).unwrap();
    record_price(&mut db, &original, None, None).unwrap();
    let mut corrected: PricePoint = serde_json::from_str(&encode(&original).unwrap()).unwrap();
    corrected.day = "2024-02-29".into();
    corrected.amount = 11;
    correct_price(&mut db, &original, &corrected).unwrap();
    correct_price(&mut db, &original, &corrected).unwrap();
    corrected.amount = 15;
    assert_eq!(
        correct_price(&mut db, &original, &corrected),
        Err(EconomyError::Conflict)
    );
    corrected.category = "另一类".into();
    assert_eq!(
        correct_price(&mut db, &original, &corrected),
        Err(EconomyError::InvalidInput)
    );
    let rows: Vec<PricePoint> = payloads(
        &db,
        "SELECT payload FROM price_points WHERE day = '2024-02-29'",
        [],
    )
    .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].amount, 11);
    assert_eq!(
        remove_price(&mut db, &original.id, Some(&original)),
        Err(EconomyError::Conflict)
    );
    for _ in 0..2 {
        remove_price(&mut db, &original.id, Some(&rows[0])).unwrap();
    }
    let remaining: Vec<MarketItem> = payloads(&db, "SELECT payload FROM market_items", []).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].name, original.name);
    save_item(&db, &remaining[0], Some(&remaining[0]), true).unwrap();
}

#[test]
fn account_periods_include_whole_months_across_years_and_all_history() {
    let mut db = open(Path::new(":memory:")).unwrap();
    for (id, day) in [
        ("a", "2024-02-29"),
        ("b", "2025-10-31"),
        ("c", "2025-11-01"),
        ("d", "2025-12-30"),
        ("e", "2026-01-31"),
        ("f", "2026-01-31"),
        ("g", "2026-02-01"),
    ] {
        let entry = serde_json::from_value(serde_json::json!({
            "id":id, "day":day, "name":"装备", "category":"装备交易",
            "amount":500, "currency":"cny", "direction":"income", "fee":25,
            "channel":"", "note":""
        }))
        .unwrap();
        record(&mut db, &entry, None).unwrap();
    }
    let ids = |range| {
        account_entries(&db, "2026-01", range)
            .unwrap()
            .into_iter()
            .map(|row| row.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(AccountPeriod::default()), ["f", "e"]);
    assert_eq!(ids(AccountPeriod::ThreeMonths), ["f", "e", "d", "c"]);
    assert_eq!(ids(AccountPeriod::All), ["g", "f", "e", "d", "c", "b", "a"]);
    assert!(account_entries(&db, "2026-13", AccountPeriod::ThreeMonths).is_err());
    assert!(account_entries(&db, "0001-01", AccountPeriod::ThreeMonths)
        .unwrap()
        .is_empty());
}

#[test]
fn inventory_ownership_separates_same_items_and_checks_conflicts() {
    let mut db = open(Path::new(":memory:")).unwrap();
    db.execute_batch(
        "ATTACH DATABASE ':memory:' AS roster;
      CREATE TABLE roster.character_profiles(id TEXT PRIMARY KEY);
      INSERT INTO roster.character_profiles VALUES ('p1'),('p2');",
    )
    .unwrap();
    for owner in ["p1", "p2"] {
        let change: StockChange = serde_json::from_value(serde_json::json!({
            "id": owner, "itemId":owner, "name":"item","category":"goods","characterId":owner,"delta":3
        })).unwrap();
        change_stock(&mut db, &change).unwrap();
        change_stock(&mut db, &change).unwrap();
    }
    let mut move_item: StockChange = serde_json::from_value(serde_json::json!({
        "id":"move", "itemId":"p1", "name":"item","category":"goods","characterId":"p2","previousOwner":"p1","delta":0
    })).unwrap();
    assert_eq!(
        change_stock(&mut db, &move_item),
        Err(EconomyError::Conflict)
    );
    move_item.character_id = None;
    change_stock(&mut db, &move_item).unwrap();
    change_stock(&mut db, &move_item).unwrap();
    assert_eq!(
        db.query_row("SELECT sum(quantity) FROM stock", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        6
    );
    move_item.id = "stale".into();
    assert_eq!(
        change_stock(&mut db, &move_item),
        Err(EconomyError::Conflict)
    );
}

#[test]
fn account_ownership_is_checked_and_reassignment_never_replays_stock() {
    let mut db = open(Path::new(":memory:")).unwrap();
    db.execute_batch(
        "ATTACH DATABASE ':memory:' AS roster;
        CREATE TABLE roster.character_profiles(id TEXT PRIMARY KEY);
        INSERT INTO roster.character_profiles VALUES ('p1'),('p2');",
    )
    .unwrap();
    let purchase = |owner: &str| -> AccountEntry {
        serde_json::from_value(serde_json::json!({
            "id":"row","day":"2026-12-01","name":"剑","category":"装备",
            "amount":500,"currency":"coin","direction":"expense","fee":0,
            "channel":"","note":"","characterId":owner,"stock":{"id":"s","quantity":1}
        }))
        .unwrap()
    };
    assert_eq!(
        record(&mut db, &purchase("missing"), None),
        Err(EconomyError::CharacterUnavailable)
    );
    record(&mut db, &purchase("p1"), None).unwrap();
    for _ in 0..2 {
        record(&mut db, &purchase("p2"), Some(purchase("p1"))).unwrap();
    }
    let mut edited = purchase("p1");
    edited.amount += 1;
    assert_eq!(
        record(&mut db, &edited, Some(purchase("p2"))),
        Err(EconomyError::InvalidInput)
    );
    edited.amount -= 1;
    edited.character_id = None;
    assert_eq!(
        record(&mut db, &edited, Some(purchase("p1"))),
        Err(EconomyError::Conflict)
    );
    record(&mut db, &edited, Some(purchase("p2"))).unwrap();
    let rows: Vec<AccountEntry> = payloads(&db, "SELECT payload FROM account_entries", []).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].character_id.is_none());
    assert_eq!(
        db.query_row("SELECT quantity FROM stock", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[test]
fn stock_trade_is_atomic_snapshots_do_not_follow_inventory_and_retries_do_not_double_count() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let purchase = AccountEntry {
        warehouse: None,
        id: "buy".into(),
        voided: false,
        revision: 0,
        character_id: None,
        day: "2026-12-01".into(),
        name: "剑".into(),
        category: "装备".into(),
        currency: Currency::Coin,
        direction: Direction::Expense,
        amount: 100,
        fee: 0,
        channel: "".into(),
        note: "".into(),
        stock: Some(Trade {
            id: "sword".into(),
            quantity: 2,
        }),
    };
    record(&mut db, &purchase, None).unwrap();
    record(&mut db, &purchase, None).unwrap();
    let mut sale = AccountEntry {
        id: "sell".into(),
        direction: Direction::Income,
        currency: Currency::Cny,
        fee: 10,
        stock: Some(Trade {
            id: "sword".into(),
            quantity: 3,
        }),
        ..purchase
    };
    assert_eq!(
        record(&mut db, &sale, None),
        Err(EconomyError::InsufficientStock)
    );
    sale.stock.as_mut().unwrap().quantity = 1;
    db.execute_batch("CREATE TRIGGER fail_sale BEFORE INSERT ON account_entries BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
    assert_eq!(
        record(&mut db, &sale, None),
        Err(EconomyError::StorageUnavailable)
    );
    let quantity = |db: &Connection| {
        db.query_row("SELECT quantity FROM stock WHERE id = 'sword'", [], |row| {
            row.get::<_, i64>(0)
        })
        .unwrap()
    };
    assert_eq!(quantity(&db), 2);
    db.execute_batch("DROP TRIGGER fail_sale;").unwrap();
    record(&mut db, &sale, None).unwrap();
    record(&mut db, &sale, None).unwrap();
    assert_eq!(quantity(&db), 1);
    let rows: Vec<AccountEntry> = payloads(
        &db,
        "SELECT payload FROM account_entries ORDER BY rowid",
        [],
    )
    .unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].stock.as_ref().unwrap().quantity, 2);
    assert_eq!(rows[1].fee, 10);
    let revise = |old: &AccountEntry, n: i64, voided: bool| {
        let mut next: AccountEntry = serde_json::from_str(&encode(old).unwrap()).unwrap();
        next.revision += 1;
        next.voided = voided;
        next.stock.as_mut().unwrap().quantity = n;
        next
    };
    let copy = |old: &AccountEntry| serde_json::from_str(&encode(old).unwrap()).unwrap();
    assert_eq!(
        correct_account(&mut db, copy(&rows[0]), revise(&rows[0], 2, true)),
        Err(EconomyError::InsufficientStock)
    );
    for _ in 0..2 {
        correct_account(&mut db, copy(&sale), revise(&sale, 2, false)).unwrap();
    }
    assert_eq!(quantity(&db), 0);
    assert_eq!(
        correct_account(&mut db, copy(&sale), revise(&sale, 1, true)),
        Err(EconomyError::Conflict)
    );
    let sold = revise(&sale, 2, false);
    for _ in 0..2 {
        correct_account(&mut db, copy(&sold), revise(&sold, 2, true)).unwrap();
    }
    assert_eq!(quantity(&db), 2);
    assert_eq!(
        account_entries(&db, "2026-12", AccountPeriod::All)
            .unwrap()
            .len(),
        1
    );
    assert_eq!(record(&mut db, &sale, None), Err(EconomyError::Conflict));
}
