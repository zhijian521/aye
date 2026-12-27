use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::ocr::Line;

#[path = "reminder_parser.rs"]
mod parser;

#[derive(Deserialize)]
struct SceneRule {
    name: String,
    aliases: Vec<String>,
}

#[derive(Deserialize)]
struct Rules {
    scenes: Vec<SceneRule>,
}

fn rules() -> &'static Rules {
    static RULES: OnceLock<Rules> = OnceLock::new();
    RULES.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../src/features/fantasy-assistant/recognition/fengyao-maps.json"
        ))
        .expect("bundled reminder map rules")
    })
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ReminderKind {
    Fengyao,
    Yaowang,
    Yecha,
    Yiguan,
    Stars,
    Nursery,
}

impl ReminderKind {
    fn label(self) -> &'static str {
        match self {
            Self::Fengyao => "封妖",
            Self::Yaowang => "妖王",
            Self::Yecha => "梦魇夜叉",
            Self::Yiguan => "衣冠古丘",
            Self::Stars => "二十八星宿",
            Self::Nursery => "宝宝幼儿园",
        }
    }
}

struct ReminderFilter {
    kind: ReminderKind,
    scenes: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SpawnAlert {
    id: String,
    kind: ReminderKind,
    scene: String,
    coordinates: Option<String>,
    text: String,
    at: i64,
}

#[derive(Default)]
pub(crate) struct Tracker(HashMap<ReminderKind, parser::SeenMessages>);

impl Tracker {
    pub fn read(&mut self, lines: &[Line]) -> Vec<SpawnAlert> {
        let rows = message_rows(lines);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let mut hits = Vec::new();
        for kind in [
            ReminderKind::Fengyao,
            ReminderKind::Yaowang,
            ReminderKind::Yecha,
            ReminderKind::Yiguan,
            ReminderKind::Stars,
            ReminderKind::Nursery,
        ] {
            let filter = ReminderFilter {
                kind,
                scenes: Vec::new(),
            };
            hits.extend(
                self.0
                    .entry(kind)
                    .or_default()
                    .absorb(parser::candidates(&rows, &filter), now),
            );
        }
        hits.sort_by_key(|(index, _)| *index);
        hits.into_iter().map(|(_, alert)| alert).collect()
    }
}

fn compact(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}

// Adapted from mh-toolbox-rs: reassemble colored OCR fragments and the channel badge by row.
fn message_rows(lines: &[Line]) -> Vec<String> {
    let mut boxes: Vec<_> = lines
        .iter()
        .filter_map(|line| line.bounds.as_ref().map(|bounds| (line, bounds)))
        .collect();
    if boxes.len() != lines.len() {
        return lines.iter().map(|line| line.text.clone()).collect();
    }
    let center = |bounds: &crate::ocr::Bounds| bounds.y + bounds.height / 2.0;
    boxes.sort_by(|(_, a), (_, b)| center(a).total_cmp(&center(b)));
    let mut rows: Vec<Vec<_>> = Vec::new();
    for (line, bounds) in boxes {
        if let Some(row) = rows.last_mut().filter(|row| {
            let (_, first) = row[0];
            (center(first) - center(bounds)).abs() <= first.height.max(bounds.height) / 2.0
        }) {
            row.push((line, bounds));
        } else {
            rows.push(vec![(line, bounds)]);
        }
    }
    rows.into_iter()
        .map(|mut row| {
            row.sort_by(|(_, a), (_, b)| a.x.total_cmp(&b.x));
            let mut text = String::new();
            for (line, bounds) in row {
                let raw = compact(&line.text).replace("系統", "系统");
                let label = raw.trim_matches(['[', ']', '【', '】', '［', '］']);
                let system_body = raw
                    .strip_prefix("系统")
                    .or_else(|| raw.strip_prefix("（系统》"));
                if let Some(body) = system_body.filter(|_| bounds.x < 80.0 && text.is_empty()) {
                    text.push_str("[系统]");
                    text.push_str(body);
                } else if bounds.x < 80.0 && label == "系统" {
                    text.push_str("[系统]");
                } else if bounds.x < 80.0
                    && ["世界", "当前", "队伍", "帮派", "传闻", "门派", "私聊"].contains(&label)
                {
                    text.push('[');
                    text.push_str(label);
                    text.push(']');
                } else {
                    text.push_str(&raw);
                }
            }
            text
        })
        .collect()
}
