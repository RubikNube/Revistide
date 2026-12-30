use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

fn rounded(n: f64) -> f64 {
    let factor = 10_f64.powf(n.log10().floor() - 1.0);
    (n / factor).round() * factor
}

pub fn population_choices(q: &mut Question, population: f64, name: &str, year: &Value) {
    let rank = rand::random_range(0..4);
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
    q.options.shuffle(&mut rand::rng());
    let mut count = format!("{:.0}", rounded(population));
    for index in (1..count.len()).rev().skip(2).step_by(3) {
        count.insert(index, '.');
    }
    q.answer_label = format!("{name}: ca. {count} Einwohner ({year})");
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnswerStyle {
    #[default]
    MultipleChoice,
    Typed,
}
impl AnswerStyle {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::MultipleChoice => "multiple_choice",
            Self::Typed => "typed",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Item {
    pub id: String,
    pub question: String,
    pub answer: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wikipedia_url: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CollectionInput {
    #[serde(default)]
    pub answer_style: AnswerStyle,
    pub schema_version: u32,
    pub task_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_image: Option<String>,
    pub title: String,
    pub items: Vec<Item>,
}
impl CollectionInput {
    pub fn validate(&self) -> Result<(), String> {
        crate::covers::validate(self.cover_image.as_deref())?;
        if self.schema_version != 1 || self.task_type != "multiple_choice" {
            return Err("Unbekannte Formatversion oder Aufgabenart.".into());
        }
        if self.title.trim().is_empty() || self.title.chars().count() > 200 {
            return Err("Titel muss 1–200 Zeichen enthalten.".into());
        }
        if self.items.is_empty() || self.items.len() > 5000 {
            return Err("Eine Liste benötigt 1–5000 Einträge.".into());
        }
        let mut ids = HashSet::new();
        for (index, item) in self.items.iter().enumerate() {
            let error = if item.id.is_empty()
                || item.id.len() > 100
                || !item
                    .id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
            {
                Some("ID: nur Buchstaben, Zahlen, - und _, maximal 100 Zeichen")
            } else if !ids.insert(&item.id) {
                Some("ID doppelt vorhanden")
            } else if item.question.trim().is_empty() || item.question.chars().count() > 2000 {
                Some("Frage fehlt oder ist zu lang (maximal 2000 Zeichen)")
            } else if item.answer.trim().is_empty() || item.answer.chars().count() > 500 {
                Some("Antwort fehlt oder ist zu lang (maximal 500 Zeichen)")
            } else if item
                .wikipedia_url
                .as_deref()
                .is_some_and(|s| !valid_wikipedia(s))
            {
                Some("Wikipedia-Link muss eine HTTPS-URL zu wikipedia.org sein")
            } else {
                None
            };
            if let Some(error) = error {
                return Err(format!("Eintrag {} ({}): {}.", index + 1, item.id, error));
            }
        }
        Ok(())
    }
}
/// Import/export envelope shared by supported collection kinds.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CollectionDocument {
    #[serde(default)]
    pub answer_style: AnswerStyle,
    pub schema_version: u32,
    pub task_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_image: Option<String>,
    pub title: String,
    pub items: Vec<Value>,
}
impl CollectionDocument {
    pub fn validate(&self) -> Result<(), String> {
        crate::covers::validate(self.cover_image.as_deref())?;
        if self.task_type == "multiple_choice" {
            let input: CollectionInput =
                serde_json::from_value(serde_json::to_value(self).unwrap())
                    .map_err(|e| e.to_string())?;
            return input.validate();
        }
        if self.schema_version != 1
            || !["map", "point_location"].contains(&self.task_type.as_str())
            || self.answer_style != AnswerStyle::MultipleChoice
        {
            return Err("Unbekannte Formatversion oder Aufgabenart.".into());
        }
        if self.title.trim().is_empty()
            || self.title.chars().count() > 200
            || self.items.is_empty()
            || self.items.len() > 5000
        {
            return Err(
                "Titel muss 1–200 Zeichen enthalten; eine Liste benötigt 1–5000 Einträge.".into(),
            );
        }
        let mut ids = HashSet::new();
        for (i, value) in self.items.iter().enumerate() {
            let item_id = value["id"].as_str().unwrap_or_default();
            if self.task_type == "map" {
                let _: MapItem = serde_json::from_value(value.clone())
                    .map_err(|e| format!("Eintrag {}: {e}", i + 1))?;
            }
            if item_id.is_empty()
                || item_id.len() > 100
                || !item_id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
                || !ids.insert(item_id.to_owned())
            {
                return Err(format!("Eintrag {}: ungültige oder doppelte ID.", i + 1));
            }
            handler(&self.task_type)?
                .validate(value)
                .map_err(|e| format!("Eintrag {} ({}): {e}", i + 1, item_id))?;
        }
        Ok(())
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MapItem {
    pub id: String,
    pub question: String,
    pub map_id: String,
    pub answer_feature_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wikipedia_url: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MapReference {
    pub id: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport_id: Option<String>,
}
impl MapReference {
    pub fn current(id: &str, viewport_id: Option<String>) -> Result<Self, String> {
        let map = crate::maps::current(id)?;
        Ok(Self {
            id: id.into(),
            version: map.version.clone(),
            viewport_id,
        })
    }
}
pub fn valid_wikipedia(s: &str) -> bool {
    url::Url::parse(s).is_ok_and(|u| {
        u.scheme() == "https"
            && u.username().is_empty()
            && u.password().is_none()
            && u.host_str()
                .is_some_and(|h| h == "wikipedia.org" || h.ends_with(".wikipedia.org"))
    })
}
pub fn normalized(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub collection_id: String,
    pub local_id: String,
    pub kind: String,
    pub version: i64,
    pub payload: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptionChoice {
    pub id: String,
    pub label: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Question {
    #[serde(default)]
    pub answer_style: AnswerStyle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map: Option<MapReference>,
    pub id: String,
    pub task: Task,
    pub prompt: String,
    pub options: Vec<OptionChoice>,
    pub expected: String,
    pub answer_label: String,
    pub wikipedia_url: Option<String>,
    pub response: Option<Feedback>,
    #[serde(default)]
    pub point_features: Vec<crate::locations::PointFeature>,
    #[serde(default)]
    pub flag: Option<String>,
    #[serde(default)]
    pub geo: Option<crate::geography::GeoReference>,
    #[serde(default)]
    pub geo_ids: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Feedback {
    pub selected: String,
    pub correct: bool,
    pub expected: String,
    pub answer_label: String,
    pub wikipedia_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub details: Vec<Value>,
}
/// Each task extension implements content validation, generation and checking.
/// Scheduling and session persistence depend only on this interface.
pub trait TaskHandler: Sync {
    fn validate(&self, payload: &Value) -> Result<(), String>;
    fn generate(&self, task: &Task, pool: &[Task]) -> Result<Question, String>;
    fn check(&self, question: &Question, selected: &str) -> Result<bool, String>;
}
struct MultipleChoice;
struct Country;
struct MapTask;
static MAP: MapTask = MapTask;
static MULTIPLE_CHOICE: MultipleChoice = MultipleChoice;
static COUNTRY: Country = Country;
pub fn handler(kind: &str) -> Result<&'static dyn TaskHandler, String> {
    match kind {
        "multiple_choice" => Ok(&MULTIPLE_CHOICE),
        "package" => Ok(&crate::packages::Regional),
        "country" => Ok(&COUNTRY),
        "map" => Ok(&MAP),
        "point_location" => Ok(&crate::locations::POINT),
        "geographic" => Ok(&crate::geography::GEOGRAPHIC),
        "capital" | "flag" | "population" => Ok(&crate::world::WORLD),
        _ => Err(format!("Unbekannte Aufgabenart: {kind}")),
    }
}
pub(crate) fn text<'a>(payload: &'a Value, key: &str) -> &'a str {
    payload[key].as_str().unwrap_or_default()
}
pub(crate) fn base(task: &Task) -> Question {
    Question {
        answer_style: AnswerStyle::default(),
        map: None,
        id: uuid::Uuid::new_v4().to_string(),
        task: task.clone(),
        prompt: String::new(),
        options: vec![],
        expected: String::new(),
        answer_label: String::new(),
        wikipedia_url: task.payload["wikipedia_url"].as_str().map(String::from),
        response: None,
        point_features: vec![],
        flag: None,
        geo: None,
        geo_ids: vec![],
    }
}
/// Generation style is separate from task identity and learning progress.
pub fn generate(task: &Task, pool: &[Task], style: AnswerStyle) -> Result<Question, String> {
    if task.kind == "multiple_choice" && style == AnswerStyle::Typed {
        MULTIPLE_CHOICE.validate(&task.payload)?;
        let mut q = base(task);
        q.answer_style = style;
        q.prompt = text(&task.payload, "question").into();
        q.answer_label = text(&task.payload, "answer").trim().into();
        q.expected = q.answer_label.clone();
        Ok(q)
    } else {
        handler(&task.kind)?.generate(task, pool)
    }
}

fn typed_matches(expected: &str, selected: &str) -> bool {
    let a: Vec<char> = normalized(expected).chars().collect();
    let b: Vec<char> = normalized(selected).chars().collect();
    if a == b {
        return true;
    }
    if a.iter().chain(&b).any(|c| c.is_numeric())
        || a.iter().filter(|c| c.is_alphabetic()).count() < 5
        || b.iter().filter(|c| c.is_alphabetic()).count() < 5
        || a.len().abs_diff(b.len()) > 1
    {
        return false;
    }
    let i = a
        .iter()
        .zip(&b)
        .position(|(x, y)| x != y)
        .unwrap_or(a.len().min(b.len()));
    if a.len() == b.len() {
        (a[i].is_alphabetic() && b[i].is_alphabetic() && a[i + 1..] == b[i + 1..])
            || (i + 1 < a.len()
                && a[i].is_alphabetic()
                && a[i + 1].is_alphabetic()
                && a[i] == b[i + 1]
                && a[i + 1] == b[i]
                && a[i + 2..] == b[i + 2..])
    } else if a.len() > b.len() {
        a[i].is_alphabetic() && a[i + 1..] == b[i..]
    } else {
        b[i].is_alphabetic() && a[i..] == b[i + 1..]
    }
}

impl TaskHandler for MultipleChoice {
    fn validate(&self, payload: &Value) -> Result<(), String> {
        let _: Item = serde_json::from_value(payload.clone()).map_err(|e| e.to_string())?;
        if text(payload, "question").trim().is_empty() || text(payload, "answer").trim().is_empty()
        {
            return Err("Frage und Antwort fehlen.".into());
        }
        Ok(())
    }
    fn generate(&self, task: &Task, pool: &[Task]) -> Result<Question, String> {
        self.validate(&task.payload)?;
        let answer = text(&task.payload, "answer").trim();
        let mut seen = HashSet::from([normalized(answer)]);
        let mut distractors = Vec::new();
        for other in pool
            .iter()
            .filter(|t| t.collection_id == task.collection_id && t.kind == task.kind)
        {
            let label = text(&other.payload, "answer").trim();
            if !label.is_empty() && seen.insert(normalized(label)) {
                distractors.push(label.to_owned());
            }
        }
        if distractors.is_empty() {
            return Err(
                "Für ein Quiz sind mindestens zwei unterschiedliche Antworten nötig.".into(),
            );
        }
        distractors.shuffle(&mut rand::rng());
        distractors.truncate(3);
        let mut q = base(task);
        q.prompt = text(&task.payload, "question").into();
        q.answer_label = answer.into();
        q.expected = uuid::Uuid::new_v4().to_string();
        q.options.push(OptionChoice {
            id: q.expected.clone(),
            label: answer.into(),
        });
        q.options
            .extend(distractors.into_iter().map(|label| OptionChoice {
                id: uuid::Uuid::new_v4().to_string(),
                label,
            }));
        q.options.shuffle(&mut rand::rng());
        Ok(q)
    }
    fn check(&self, question: &Question, selected: &str) -> Result<bool, String> {
        if question.answer_style == AnswerStyle::Typed {
            if selected.trim().is_empty() || selected.chars().count() > 500 {
                return Err("Bitte eine Antwort mit 1–500 Zeichen eingeben.".into());
            }
            return Ok(typed_matches(&question.answer_label, selected));
        }
        if !question.options.iter().any(|o| o.id == selected) {
            return Err("Ungültige Antwortoption.".into());
        }
        Ok(selected == question.expected)
    }
}
impl TaskHandler for Country {
    fn validate(&self, payload: &Value) -> Result<(), String> {
        if text(payload, "code").is_empty() || text(payload, "name").is_empty() {
            return Err("Land benötigt Kennung und Namen.".into());
        }
        Ok(())
    }
    fn generate(&self, task: &Task, _: &[Task]) -> Result<Question, String> {
        self.validate(&task.payload)?;
        let mut q = base(task);
        q.map = Some(MapReference::current("world", None)?);
        q.prompt = format!("Wo liegt {}?", text(&task.payload, "name"));
        q.expected = text(&task.payload, "code").into();
        q.answer_label = text(&task.payload, "name").into();
        Ok(q)
    }
    fn check(&self, question: &Question, selected: &str) -> Result<bool, String> {
        let fallback;
        let reference = if let Some(reference) = &question.map {
            reference
        } else {
            fallback = MapReference::current("world", None)?;
            &fallback
        };
        let map = crate::maps::version(&reference.id, &reference.version)?;
        if map.feature(selected).is_none() {
            return Err("Unbekanntes Land.".into());
        }
        Ok(selected == question.expected)
    }
}
impl TaskHandler for MapTask {
    fn validate(&self, payload: &Value) -> Result<(), String> {
        let mut content = payload.clone();
        content
            .as_object_mut()
            .ok_or("Ungültige Kartenfrage.")?
            .remove("continent");
        content.as_object_mut().unwrap().remove("description");
        let item: MapItem = serde_json::from_value(content).map_err(|e| e.to_string())?;
        if item.question.trim().is_empty() || item.question.chars().count() > 2000 {
            return Err("Frage fehlt oder ist zu lang.".into());
        }
        if item
            .wikipedia_url
            .as_deref()
            .is_some_and(|s| !valid_wikipedia(s))
        {
            return Err("Ungültiger Wikipedia-Link.".into());
        }
        let map = crate::maps::current(&item.map_id)?;
        if map.feature(&item.answer_feature_id).is_none() {
            return Err("Unbekanntes Kartenmerkmal.".into());
        }
        if item
            .viewport_id
            .as_ref()
            .is_some_and(|v| !map.definition.viewports.contains_key(v))
        {
            return Err("Unbekannter Kartenausschnitt.".into());
        }
        Ok(())
    }
    fn generate(&self, task: &Task, _: &[Task]) -> Result<Question, String> {
        self.validate(&task.payload)?;
        let mut content = task.payload.clone();
        content.as_object_mut().unwrap().remove("continent");
        content.as_object_mut().unwrap().remove("description");
        let item: MapItem = serde_json::from_value(content).map_err(|e| e.to_string())?;
        let map = crate::maps::current(&item.map_id)?;
        let mut q = base(task);
        q.map = Some(MapReference::current(&item.map_id, item.viewport_id)?);
        q.prompt = item.question;
        q.answer_label = map.feature(&item.answer_feature_id).unwrap().label.clone();
        q.expected = item.answer_feature_id;
        Ok(q)
    }
    fn check(&self, question: &Question, selected: &str) -> Result<bool, String> {
        let reference = question.map.as_ref().ok_or("Kartenreferenz fehlt.")?;
        let map = crate::maps::version(&reference.id, &reference.version)?;
        if map.feature(selected).is_none() {
            return Err("Unbekanntes Kartenmerkmal.".into());
        }
        Ok(selected == question.expected)
    }
}
impl Question {
    pub fn public(&self) -> Value {
        let mut value = json!({"id": self.id, "collection_id": self.task.collection_id, "task_type": self.task.kind, "answer_style": self.answer_style, "prompt": self.prompt, "options": self.options, "response": self.response});
        let reference = self.map.clone().or_else(|| {
            if self.task.kind == "country" {
                MapReference::current("world", None).ok()
            } else {
                None
            }
        });
        value["topic"] = json!(crate::world::topic(&self.task));
        if self.task.kind == "package" {
            let p = &self.task.payload;
            value["package"] = p["package"].clone();
            value["topic_label"] = p["topic_label"].clone();
            if self.response.is_some() || p["package"]["highlight"] == true {
                value["package"]["target"] = p["target"].clone();
            }
        }
        if let Some(geo) = &self.geo {
            value["geo"] = json!(geo);
            value["topic_label"] = self.task.payload["collection_title"].clone();
        }
        if !self.point_features.is_empty() {
            value["point_features"] = json!(self.point_features);
        }
        if let Some(flag) = &self.flag {
            value["flag"] = json!(flag);
        }
        if let Some(reference) = reference {
            value["map"] = json!(reference);
        }
        value
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn task(id: &str, answer: &str) -> Task {
        Task {
            id: id.into(),
            collection_id: "a".into(),
            local_id: id.into(),
            kind: "multiple_choice".into(),
            version: 1,
            payload: json!({"id": id, "question": "Frage?", "answer": answer}),
        }
    }
    #[test]
    fn options_are_distinct_and_answer_is_checked() {
        let pool = vec![
            task("a", "Berlin"),
            task("b", " berlin "),
            task("c", "Paris"),
            task("d", "Rom"),
            task("e", "Wien"),
            task("f", "Prag"),
        ];
        let q = MULTIPLE_CHOICE.generate(&pool[0], &pool).unwrap();
        assert_eq!(q.options.len(), 4);
        assert_eq!(
            q.options
                .iter()
                .map(|o| normalized(&o.label))
                .collect::<HashSet<_>>()
                .len(),
            4
        );
        assert!(MULTIPLE_CHOICE.check(&q, &q.expected).unwrap());
        assert!(MULTIPLE_CHOICE.check(&q, "invalid").is_err());
        assert!(q.public().get("expected").is_none());
        assert!(q.public().get("task").is_none());
    }
    #[test]
    fn typed_answer_matching_and_validation() {
        for (expected, answer) in [
            ("Berlin", "  BERLIN "),
            ("New York", "new   york"),
            ("Berlin", "Berrlin"),
            ("Berlin", "Berln"),
            ("Berlin", "Berlon"),
            ("Berlin", "Berlni"),
            ("München", "München"),
            ("München", "Münchn"),
        ] {
            assert!(typed_matches(expected, answer), "{expected} / {answer}");
        }
        for (expected, answer) in [
            ("Berlin", "Borlun"),
            ("Paris", "Pari"),
            ("Rom", "Ron"),
            ("12345", "12346"),
            ("Berlin 1", "Berlon 1"),
            ("New York", "NewYork"),
            ("Berlin!", "Berlin?"),
        ] {
            assert!(!typed_matches(expected, answer), "{expected} / {answer}");
        }
        let task = task("only", "Berlin");
        let q = generate(&task, &[], AnswerStyle::Typed).unwrap();
        assert!(q.options.is_empty());
        assert!(q.public().get("answer_label").is_none());
        assert!(q.public().get("expected").is_none());
        assert!(MULTIPLE_CHOICE.check(&q, "Berln").unwrap());
        assert!(MULTIPLE_CHOICE.check(&q, "  ").is_err());
        assert!(MULTIPLE_CHOICE.check(&q, &"x".repeat(501)).is_err());
        let mut legacy = serde_json::to_value(&q).unwrap();
        legacy.as_object_mut().unwrap().remove("answer_style");
        assert_eq!(
            serde_json::from_value::<Question>(legacy)
                .unwrap()
                .answer_style,
            AnswerStyle::MultipleChoice
        );
    }
    #[test]
    fn small_pool() {
        let pool = vec![task("a", "A"), task("b", "B")];
        assert_eq!(
            MULTIPLE_CHOICE
                .generate(&pool[0], &pool)
                .unwrap()
                .options
                .len(),
            2
        );
        assert!(MULTIPLE_CHOICE.generate(&pool[0], &pool[..1]).is_err());
    }
    #[test]
    fn validates_links_and_duplicate_ids() {
        assert!(valid_wikipedia("https://de.wikipedia.org/wiki/Erde"));
        assert!(!valid_wikipedia("https://wikipedia.org.evil.test/"));
        assert!(!valid_wikipedia("javascript:alert(1)"));
        let input = CollectionInput {
            answer_style: AnswerStyle::default(),
            cover_image: None,
            schema_version: 1,
            task_type: "multiple_choice".into(),
            title: "A".into(),
            items: vec![
                Item {
                    id: "a".into(),
                    question: "Q".into(),
                    answer: "A".into(),
                    wikipedia_url: None
                };
                2
            ],
        };
        assert!(input.validate().unwrap_err().contains("Eintrag 2"));
    }
}
