//! 复用养老助手的窗口匹配规则，轮询与截图会话相互独立。
use super::{activity, links, open, LedgerError, Result, FILE_NAME};
use rusqlite::{params, Connection, TransactionBehavior};
use std::{
    collections::{HashMap, HashSet},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Manager};
static FAILED: AtomicBool = AtomicBool::new(false);
const GRACE_MS: i64 = 25_000;
pub(super) fn failed() -> bool {
    FAILED.load(Ordering::Relaxed)
}

pub fn start(app: &AppHandle) {
    let Ok(dir) = app.path().app_local_data_dir() else {
        return;
    };
    std::thread::spawn(move || loop {
        if crate::fantasy_store::ready() {
            let result: Result<()> = crate::fantasy_store::in_space(&dir, None, |space, _, _| {
                let path = space.join(FILE_NAME);
                if !path.is_file() {
                    return Ok(());
                }
                let check =
                    Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
                let version: i64 = check.pragma_query_value(None, "user_version", |r| r.get(0))?;
                if version != super::SCHEMA_VERSION || !activity::automatic(&check)? {
                    return Ok(());
                }
                drop(check);
                let mut db = open(&path)?;
                let windows = windows::scan().map_err(|_| LedgerError::StorageUnavailable)?;
                links::attach(&db)?;
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(|_| LedgerError::ClockError)?
                    .as_millis() as i64;
                reconcile(&mut db, &windows, now)
            });
            FAILED.store(result.is_err(), Ordering::Relaxed);
        }
        std::thread::sleep(Duration::from_secs(5));
    });
}

fn normalized(server: &str) -> String {
    server
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '[' | ']' | '·' | '・' | '【' | '】'))
        .collect()
}

fn matches(roles: &[(String, String, String)], windows: &[GameOnlineRole]) -> HashSet<String> {
    let mut result = HashSet::new();
    let mut ambiguous = HashSet::new();
    for window in windows {
        let short = normalized(&window.server);
        let full = normalized(&window.region) + &short;
        let candidates: Vec<_> = roles
            .iter()
            .filter(|(_, server, game)| {
                *game == window.game_id
                    && (server.is_empty() || *server == short || *server == full)
            })
            .collect();
        for (role, _, _) in &candidates {
            if candidates.len() != 1 || !result.insert(role.clone()) {
                ambiguous.insert(role.clone());
            }
        }
    }
    result.retain(|role| !ambiguous.contains(role));
    result
}

fn reconcile(db: &mut Connection, windows: &[GameOnlineRole], now: i64) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !activity::automatic(&tx)? {
        return Ok(());
    }
    let roster = links::profiles(&tx)?
        .into_iter()
        .filter(|p| !p.game_id.is_empty())
        .map(|p| {
            (
                p.role_id,
                normalized(&p.server),
                p.game_id.trim().trim_start_matches('0').to_owned(),
            )
        })
        .collect::<Vec<_>>();
    let mut detected = matches(&roster, windows);
    let pauses = tx
        .prepare("SELECT role_id, last_seen FROM timer_pauses")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (role, last) in pauses {
        if detected.remove(&role) {
            tx.execute(
                "UPDATE timer_pauses SET last_seen=?1 WHERE role_id=?2",
                params![now, role],
            )?;
        } else if now - last > GRACE_MS {
            tx.execute("DELETE FROM timer_pauses WHERE role_id=?1", [role])?;
        }
    }
    let active = tx
        .prepare(
            "SELECT role_id, s.id, last_seen FROM point_card_sessions s
         LEFT JOIN session_modes m USING(id) WHERE seconds IS NULL",
        )?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                (r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?),
            ))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    for (role, (id, seen)) in active {
        if let Some(last) = seen {
            // 超过宽限期按最后一次确认在线的时间结算，重启或休眠的空档不补扣。
            if now - last > GRACE_MS {
                activity::finish(&tx, &id, last)?;
                continue;
            }
            if detected.contains(&role) && now >= last {
                tx.execute(
                    "UPDATE session_modes SET last_seen=?1 WHERE id=?2",
                    params![now, id],
                )?;
            }
        }
        detected.remove(&role);
    }
    let day: String = tx.query_row("SELECT date(?1/1000,'unixepoch','localtime')", [now], |r| {
        r.get(0)
    })?;
    for role in detected {
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM fantasy_timers WHERE role_id=? AND payload IS NOT NULL)",
            [&role],
            |r| r.get::<_, bool>(0),
        )? {
            continue;
        }
        let id = uuid::Uuid::new_v4().to_string();
        activity::insert_session(
            &tx,
            &id,
            &role,
            &day,
            activity::card_price(&tx)?,
            Some(now),
            None,
        )?;
        activity::set_mode(&tx, &id, true, activity::billing(&tx)?, Some(now))?;
    }
    tx.commit()?;
    Ok(())
}

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct GameOnlineRole {
    pub region: String,
    pub server: String,
    pub game_id: String,
}

#[cfg(any(windows, test))]
fn parse_title(title: &str) -> Option<GameOnlineRole> {
    let body = title
        .strip_prefix("梦幻西游 ONLINE - (")?
        .strip_suffix(')')?;
    let (realm, role) = body.split_once(" - ")?;
    let (region, server) = realm.strip_suffix(']')?.rsplit_once('[')?;
    let (name, id) = role.strip_suffix(']')?.rsplit_once('[')?;
    let id = id.trim_start_matches('0');
    if region.trim().is_empty()
        || server.trim().is_empty()
        || name.trim().is_empty()
        || id.is_empty()
        || id.len() > 20
        || !id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    Some(GameOnlineRole {
        region: region.trim().into(),
        server: server.trim().into(),
        game_id: id.into(),
    })
}

fn unique_roles(mut roles: Vec<GameOnlineRole>) -> Vec<GameOnlineRole> {
    roles.sort_unstable();
    roles.dedup();
    roles
}

mod windows {
    use super::{parse_title, GameOnlineRole};
    use ::windows::core::{BOOL, PWSTR};
    use ::windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use ::windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use ::windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, EnumWindows, GetClassNameW, GetWindowThreadProcessId,
    };
    use std::collections::HashMap;

    #[derive(Default)]
    struct Scan {
        roles: Vec<GameOnlineRole>,
        game_clients: HashMap<u32, Result<bool, String>>,
    }

    fn is_game_client(pid: u32) -> Result<bool, String> {
        // SAFETY: 只查询映像路径，成功打开的句柄在返回前关闭。
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
                .map_err(|error| error.to_string())?;
            let mut path = [0u16; 1024];
            let mut size = path.len() as u32;
            let result = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut size,
            );
            let _ = CloseHandle(process);
            result.map_err(|error| error.to_string())?;
            Ok(String::from_utf16_lossy(&path[..size as usize])
                .rsplit('\\')
                .next()
                .is_some_and(|name| name.eq_ignore_ascii_case("mhmain.exe")))
        }
    }

    fn title_of(hwnd: HWND) -> String {
        let mut text = [0u16; 512];
        // 只对游戏窗口读取标题，不建立截图会话。
        let len =
            unsafe { ::windows::Win32::UI::WindowsAndMessaging::GetWindowTextW(hwnd, &mut text) };
        String::from_utf16_lossy(&text[..len as usize])
    }

    fn class_of(hwnd: HWND) -> String {
        let mut class = [0u16; 64];
        // SAFETY: 缓冲区在调用期间有效，失败时计数为 0。
        let len = unsafe { GetClassNameW(hwnd, &mut class) };
        String::from_utf16_lossy(&class[..len as usize])
    }

    unsafe extern "system" fn collect_role(hwnd: HWND, param: LPARAM) -> BOOL {
        // SAFETY: 枚举同步执行；param 指向 scan 中仍存活的缓冲区。
        unsafe {
            let scan = &mut *(param.0 as *mut Scan);
            if let Some(role) = parse_title(&title_of(hwnd)) {
                let mut pid = 0;
                if GetWindowThreadProcessId(hwnd, Some(&mut pid)) != 0
                    && matches!(
                        scan.game_clients
                            .entry(pid)
                            .or_insert_with(|| is_game_client(pid)),
                        Ok(true)
                    )
                {
                    scan.roles.push(role);
                }
            }
        }
        BOOL(1)
    }

    unsafe extern "system" fn collect_child(hwnd: HWND, param: LPARAM) -> BOOL {
        if class_of(hwnd) == "WSGAME" {
            // SAFETY: 沿用同一同步枚举提供的参数。
            return unsafe { collect_role(hwnd, param) };
        }
        BOOL(1)
    }

    unsafe extern "system" fn collect_top(hwnd: HWND, param: LPARAM) -> BOOL {
        // SAFETY: 递归枚举不持有对 Scan 的引用，且不会把参数留到调用结束后。
        unsafe {
            match class_of(hwnd).as_str() {
                "MHXYMainFrame" => {
                    let _ = collect_role(hwnd, param);
                    // 叠放的后台角色是隐藏子窗，不能按可见性过滤。
                    let _ = EnumChildWindows(Some(hwnd), Some(collect_child), param);
                }
                "WSGAME" => return collect_role(hwnd, param),
                _ => {}
            }
        }
        BOOL(1)
    }

    pub(super) fn scan() -> Result<Vec<GameOnlineRole>, String> {
        let mut scan = Scan::default();
        // SAFETY: 缓冲区活到 EnumWindows 及其回调都返回。
        unsafe { EnumWindows(Some(collect_top), LPARAM(&mut scan as *mut Scan as isize)) }
            .map_err(|error| format!("读取游戏窗口失败：{error}"))?;
        // 权限失败不是下线。丢弃这次不完整的快照，不让计时器据此报下线。
        if let Some(error) = scan
            .game_clients
            .values()
            .find_map(|value| value.as_ref().err())
        {
            return Err(format!("读取梦幻西游进程失败：{error}"));
        }
        Ok(super::unique_roles(scan.roles))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use activity::{change_cards, CardChange};

    #[test]
    fn detection_handles_same_ids_gaps_pause_and_manual_override() {
        let mut db = open(std::path::Path::new(":memory:")).unwrap();
        db.execute_batch(r#"ATTACH DATABASE ':memory:' AS roster;
            CREATE TABLE roster.character_profiles (id TEXT, revision INTEGER DEFAULT 1, saved_at TEXT, draft TEXT);
            INSERT INTO roster.character_profiles(id,draft) VALUES ('p','{"name":"A","server":"甲","gameId":"001"}'),('q','{"name":"B","server":"乙","gameId":"1"}');
            INSERT INTO point_card_roles VALUES ('a','A');
            INSERT INTO point_card_role_links VALUES ('a','p');"#).unwrap();
        let windows = ["甲", "乙"].map(|server| GameOnlineRole {
            server: server.into(),
            region: "测试".into(),
            game_id: "1".into(),
        });
        let active = |db: &Connection| {
            db.query_row(
                "SELECT count(*) FROM point_card_sessions WHERE seconds IS NULL",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap()
        };
        let now = 1797768000000;
        reconcile(&mut db, &windows, now).unwrap();
        assert_eq!(active(&db), 0);
        change_cards(&mut db, &CardChange::Automatic { enabled: true }, now).unwrap();
        reconcile(&mut db, &windows, now).unwrap();
        assert_eq!(active(&db), 2);
        assert_eq!(links::list(&db).unwrap().len(), 2);
        reconcile(&mut db, &[], now + 5000).unwrap();
        reconcile(&mut db, &windows, now + 10000).unwrap();
        let id = db
            .query_row(
                "SELECT id FROM point_card_sessions WHERE role_id='a'",
                [],
                |r| r.get::<_, String>(0),
            )
            .unwrap();
        change_cards(&mut db, &CardChange::Stop { id }, now + 11000).unwrap();
        reconcile(&mut db, &[], now + 15000).unwrap();
        reconcile(&mut db, &windows, now + 20000).unwrap();
        assert_eq!(active(&db), 1);
        reconcile(&mut db, &[], now + 55000).unwrap();
        assert_eq!(active(&db), 0);
        let seconds: i64 = db
            .query_row("SELECT sum(seconds) FROM point_card_sessions", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(seconds, 30);
        let second = links::list(&db)
            .unwrap()
            .into_iter()
            .find(|row| row.character_id == "q")
            .unwrap();
        change_cards(
            &mut db,
            &CardChange::Start {
                id: "manual".into(),
                role_id: second.role_id,
                occurred_on: "2026-12-20".into(),
            },
            now + 60000,
        )
        .unwrap();
        reconcile(&mut db, &windows, now + 65000).unwrap();
        assert_eq!(active(&db), 2);
        change_cards(
            &mut db,
            &CardChange::Automatic { enabled: false },
            now + 180000,
        )
        .unwrap();
        assert_eq!(active(&db), 1);
        let seconds: i64 = db
            .query_row("SELECT sum(seconds) FROM point_card_sessions", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(seconds, 30);
    }

    #[test]
    fn duplicate_windows_count_once_and_ambiguous_servers_are_ignored() {
        let window = |server: &str| GameOnlineRole {
            region: "测试".into(),
            server: server.into(),
            game_id: "7".into(),
        };
        let windows = unique_roles(vec![window("甲"), window("乙"), window("甲")]);
        assert_eq!(windows.len(), 2);
        let roster = [
            ("a".into(), "甲".into(), "7".into()),
            ("b".into(), "乙".into(), "7".into()),
            ("c".into(), "甲".into(), String::new()),
        ];
        assert_eq!(
            matches(&roster, &windows),
            HashSet::from(["a".into(), "b".into()])
        );
        let ambiguous = [("d".into(), String::new(), "7".into())];
        assert!(matches(&ambiguous, &windows).is_empty());
    }

    #[test]
    fn reads_role_id_without_relying_on_the_nickname() {
        assert_eq!(
            parse_title("梦幻西游 ONLINE - (陕西区[大雁塔] - 某-ω号[12345678])"),
            Some(GameOnlineRole {
                region: "陕西区".into(),
                server: "大雁塔".into(),
                game_id: "12345678".into(),
            }),
        );
        assert!(parse_title("梦幻西游 ONLINE").is_none());
        assert!(parse_title("梦幻西游 聊天窗口").is_none());
        assert!(parse_title("梦幻西游 ONLINE - (陕西区[大雁塔] - 某号[abc])").is_none());
    }
}
