use super::MetricGroup;
use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Deserialize)]
struct School {
    name: String,
    skills: Vec<String>,
}
#[derive(Deserialize)]
struct Catalog {
    cap: u32,
    schools: Vec<School>,
}

fn schools() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../src/features/fantasy-assistant/characters/icon-catalog/schools.json"
        ))
        .expect("invalid school catalog")
    })
}

// 未知门派的历史档案只能从目标更新已经录入的技能。
pub(super) fn accepts_skill(school: &str, name: &str, recorded: bool) -> bool {
    schools()
        .schools
        .iter()
        .find(|entry| entry.name == school.trim())
        .map_or(recorded, |entry| {
            entry.skills.iter().any(|skill| skill == name)
        })
}

#[derive(Deserialize)]
struct Limit {
    name: String,
    cap: u32,
}
#[derive(Deserialize)]
struct Life {
    skills: Vec<Limit>,
}
#[derive(Deserialize)]
struct Cultivation {
    types: Vec<Limit>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Costs {
    life_skill: Life,
    cultivation: Cultivation,
}
#[derive(Deserialize)]
struct Training {
    rows: Vec<Limit>,
}
#[derive(Deserialize)]
struct Rules {
    trainings: Vec<Training>,
}

// 与前端 metrics.ts 共用目录。控制力沿用人物修炼上限，育兽术单独取值。
pub(super) fn limit(group: &MetricGroup, name: &str) -> u32 {
    const DEFAULT: u32 = 999_999_999;
    static COSTS: OnceLock<Costs> = OnceLock::new();
    static RULES: OnceLock<Rules> = OnceLock::new();
    let costs = || {
        COSTS.get_or_init(|| {
            serde_json::from_str(include_str!(
                "../../../src/features/fantasy-assistant/tools/level-costs.json"
            ))
            .expect("invalid level costs")
        })
    };
    let rows = match group {
        MetricGroup::SchoolSkills => return schools().cap,
        MetricGroup::LifeSkills => &costs().life_skill.skills,
        MetricGroup::Training => &costs().cultivation.types,
        MetricGroup::PetTraining => {
            let rules = RULES.get_or_init(|| {
                serde_json::from_str(include_str!(
                    "../../../src/features/fantasy-assistant/characters/icon-catalog/character-rules.json"
                )).expect("invalid training rules")
            });
            &rules.trainings[1].rows
        }
        _ => return DEFAULT,
    };
    match rows.iter().find(|row| row.name == name.trim()) {
        None => DEFAULT,
        Some(row) if *group == MetricGroup::PetTraining && row.name != "育兽术" => {
            costs().cultivation.types[0].cap
        }
        Some(row) => row.cap,
    }
}

#[test]
fn catalog_limits_are_group_specific() {
    use MetricGroup::*;
    assert_eq!(limit(&Training, "攻击修炼"), 25);
    assert_eq!(limit(&Training, "猎术修炼"), 20);
    assert_eq!(limit(&PetTraining, "攻击控制力"), 25);
    assert_eq!(limit(&PetTraining, "育兽术"), 35);
    assert_eq!(limit(&LifeSkills, "强身术"), 140);
    assert_eq!(limit(&SchoolSkills, "无双一击"), 180);
    assert_eq!(limit(&Attributes, "攻击修炼"), 999_999_999);
}
