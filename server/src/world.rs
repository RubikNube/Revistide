//! Built-in topics compose reusable task interactions and share learning identities.
use crate::tasks::{self, OptionChoice, Question, Task, TaskHandler};
use rand::seq::SliceRandom;
use serde_json::{Value, json};
use std::collections::HashSet;
pub const CONTINENTS: &[&str] = &[
    "Afrika",
    "Asien",
    "Europa",
    "Nordamerika",
    "Südamerika",
    "Ozeanien",
];
pub const TOPICS: &[(&str, &str)] = &[
    ("country", "Länder finden"),
    ("capital", "Hauptstädte zuordnen"),
    ("flag", "Flaggenquiz"),
    ("population", "Einwohnerzahl"),
    ("river", "Flüsse finden"),
    ("mountain", "Berge finden"),
    ("marine", "Ozeane & Meere finden"),
    ("lake", "Seen finden"),
    ("city", "Berühmte Städte finden"),
    ("mixed", "Gemischtes Quiz"),
];
pub fn catalog() -> Value {
    json!(
        TOPICS
            .iter()
            .map(|(id, label)| json!({"id":id,"label":label,"worldwide": *id == "marine"}))
            .collect::<Vec<_>>()
    )
}
pub fn topic(task: &Task) -> &str {
    if task.kind == "geographic" {
        return task.payload["topic"].as_str().unwrap_or("geographic");
    }
    if task.collection_id == "countries" {
        if task.kind == "point_location" {
            return task
                .local_id
                .split_once('-')
                .map(|(topic, _)| topic)
                .unwrap_or("point_location");
        }
        if task.kind == "map" {
            return task.payload["map_id"]
                .as_str()
                .unwrap_or("map")
                .strip_prefix("world-")
                .unwrap_or("map");
        }
    }
    &task.kind
}
pub fn seed_tasks() -> Result<Vec<Task>, serde_json::Error> {
    let countries: Vec<Value> = serde_json::from_str(include_str!("../data/countries.json"))?;
    let mut tasks = vec![];
    for c in countries {
        for kind in ["capital", "flag", "population"] {
            let code = c["code"].as_str().unwrap();
            let mut payload = c.clone();
            payload["wikipedia_url"] = c["wikipediaUrl"].clone();
            tasks.push(Task {
                id: format!("{kind}:{code}"),
                local_id: format!("{kind}-{code}"),
                collection_id: "countries".into(),
                kind: kind.into(),
                version: 1,
                payload,
            });
        }
    }
    Ok(tasks)
}
pub fn select(
    pool: &[Task],
    requested: &str,
    region: &str,
    count: usize,
) -> Result<Vec<Task>, String> {
    if region != "Welt" && !CONTINENTS.contains(&region) {
        return Err("Unbekannte Region.".into());
    }
    if requested == "package" {
        return Err("Unbekanntes Quizthema.".into());
    }
    if !TOPICS.iter().any(|(id, _)| *id == requested) && !pool.iter().any(|t| topic(t) == requested)
    {
        return Err("Unbekanntes Quizthema.".into());
    }
    let mut groups = std::collections::BTreeMap::<String, Vec<Task>>::new();
    for task in pool {
        let name = topic(task);
        let country = task.collection_id == "countries";
        if requested == "mixed" {
            if !country && !(task.kind == "geographic" && task.payload["include_in_mixed"] == true)
            {
                continue;
            }
        } else if name != requested {
            continue;
        }
        if region != "Welt"
            && (task.payload["worldwide"] == true || task.payload["continent"] != region)
        {
            continue;
        }
        groups
            .entry(if country {
                name.into()
            } else {
                task.collection_id.clone()
            })
            .or_default()
            .push(task.clone());
    }
    let mut groups = groups.into_values().collect::<Vec<_>>();
    for group in &mut groups {
        group.shuffle(&mut rand::rng());
    }
    let mut selected = vec![];
    let mut used = HashSet::new();
    while selected.len() < count {
        groups.shuffle(&mut rand::rng());
        let mut added = false;
        for group in &mut groups {
            while let Some(task) = group.pop() {
                let target = if task.collection_id == "countries" {
                    task.payload["code"]
                        .as_str()
                        .unwrap_or(&task.local_id)
                        .to_owned()
                } else {
                    format!("{}:{}", task.collection_id, task.local_id)
                };
                if used.insert(target) {
                    selected.push(task);
                    added = true;
                    break;
                }
            }
            if selected.len() == count {
                break;
            }
        }
        if !added {
            break;
        }
    }
    Ok(selected)
}
pub struct WorldTask;
pub static WORLD: WorldTask = WorldTask;
fn rounded(n: f64) -> f64 {
    let factor = 10_f64.powf(n.log10().floor() - 1.0);
    (n / factor).round() * factor
}
impl TaskHandler for WorldTask {
    fn validate(&self, payload: &Value) -> Result<(), String> {
        tasks::handler("country")?.validate(payload)
    }
    fn generate(&self, task: &Task, pool: &[Task]) -> Result<Question, String> {
        let mut q = tasks::handler("country")?.generate(task, pool)?;
        match task.kind.as_str() {
            "capital" => {
                let capitals = task.payload["capitals"]
                    .as_array()
                    .ok_or("Hauptstädte fehlen.")?
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" · ");
                q.prompt = format!("Zu welchem Land gehört {capitals}?");
                q.answer_label = format!("{} ({capitals})", tasks::text(&task.payload, "name"));
            }
            "flag" => {
                q.prompt = "Zu welchem Land gehört diese Flagge?".into();
                q.flag = task.payload["flag"].as_str().map(String::from);
            }
            "population" => {
                q.map = None;
                let population = task.payload["population"]
                    .as_f64()
                    .filter(|p| p.is_finite() && *p > 0.0)
                    .ok_or("Einwohnerzahl fehlt.")?;
                q.prompt = format!(
                    "Wie viele Einwohner hat {} ungefähr ({})?",
                    tasks::text(&task.payload, "name"),
                    task.payload["populationYear"]
                );
                let mut ranks = [0, 1, 2, 3];
                ranks.shuffle(&mut rand::rng());
                let rank = ranks[0];
                q.expected = uuid::Uuid::new_v4().to_string();
                q.options = (0..4)
                    .map(|i| OptionChoice {
                        id: if i == rank {
                            q.expected.clone()
                        } else {
                            uuid::Uuid::new_v4().to_string()
                        },
                        label: format!("{:.0}", rounded(population * 2_f64.powi(i - rank))),
                    })
                    .collect();
                q.answer_label = format!(
                    "{}: ca. {:.0} Einwohner ({})",
                    tasks::text(&task.payload, "name"),
                    rounded(population),
                    task.payload["populationYear"]
                );
                q.options.shuffle(&mut rand::rng());
            }
            _ => {}
        }
        Ok(q)
    }
    fn check(&self, q: &Question, selected: &str) -> Result<bool, String> {
        tasks::handler(if q.task.kind == "population" {
            "multiple_choice"
        } else {
            "country"
        })?
        .check(q, selected)
    }
}

/// Learning exposes content, not generated quiz questions or learning state.
pub fn learning_feature(task: &Task) -> Result<Value, String> {
    let payload = &task.payload;
    let label = if let Some(name) = payload["name"].as_str() {
        name.to_owned()
    } else {
        let map = crate::maps::current(payload["map_id"].as_str().ok_or("Karte fehlt.")?)?;
        map.feature(payload["answer_feature_id"].as_str().ok_or("Ziel fehlt.")?)
            .ok_or("Unbekanntes Ziel.")?
            .label
            .clone()
    };
    let mut feature = json!({"id":task.local_id, "label":label});
    for key in ["description", "wikipedia_url", "latitude", "longitude"] {
        if !payload[key].is_null() {
            feature[key] = payload[key].clone();
        }
    }
    if task.kind == "country" {
        feature["country"] = payload.clone();
    }
    Ok(feature)
}
