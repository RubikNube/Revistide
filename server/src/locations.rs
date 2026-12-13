//! Geographic points are content, independent of categories or SVG packages.
use crate::tasks::{self, Question, Task, TaskHandler};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PointItem {
    pub id: String,
    pub name: String,
    pub latitude: f64,
    pub longitude: f64,
    pub question: Option<String>,
    pub continent: Option<String>,
    pub description: Option<String>,
    pub wikipedia_url: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PointFeature {
    pub id: String,
    pub label: String,
    pub latitude: f64,
    pub longitude: f64,
}
pub struct PointLocation;
pub static POINT: PointLocation = PointLocation;
impl TaskHandler for PointLocation {
    fn validate(&self, payload: &Value) -> Result<(), String> {
        let p: PointItem = serde_json::from_value(payload.clone()).map_err(|e| e.to_string())?;
        if p.name.trim().is_empty() || p.name.chars().count() > 500 {
            return Err("Ort benötigt einen Namen mit 1–500 Zeichen.".into());
        }
        if !p.latitude.is_finite()
            || !(-90.0..=90.0).contains(&p.latitude)
            || !p.longitude.is_finite()
            || !(-180.0..=180.0).contains(&p.longitude)
        {
            return Err("Breitengrad muss −90 bis 90, Längengrad −180 bis 180 sein.".into());
        }
        if p.question
            .as_ref()
            .is_some_and(|s| s.trim().is_empty() || s.chars().count() > 2000)
            || p.description
                .as_ref()
                .is_some_and(|s| s.chars().count() > 2000)
        {
            return Err("Frage oder Beschreibung ist ungültig (maximal 2000 Zeichen).".into());
        }
        if p.continent
            .as_ref()
            .is_some_and(|s| !crate::world::CONTINENTS.contains(&s.as_str()))
        {
            return Err("Unbekannter Kontinent.".into());
        }
        if p.wikipedia_url
            .as_ref()
            .is_some_and(|s| !tasks::valid_wikipedia(s))
        {
            return Err("Ungültiger Wikipedia-Link.".into());
        }
        Ok(())
    }
    fn generate(&self, task: &Task, pool: &[Task]) -> Result<Question, String> {
        self.validate(&task.payload)?;
        let mut q = tasks::base(task);
        q.map = Some(tasks::MapReference::current("world", None)?);
        q.prompt = task.payload["question"]
            .as_str()
            .map(String::from)
            .unwrap_or_else(|| format!("Wo liegt {}?", tasks::text(&task.payload, "name")));
        q.expected = task.local_id.clone();
        q.answer_label = tasks::text(&task.payload, "name").into();
        let topic = crate::world::topic(task);
        q.point_features = pool
            .iter()
            .filter(|t| {
                t.collection_id == task.collection_id
                    && t.kind == "point_location"
                    && crate::world::topic(t) == topic
            })
            .map(|t| PointFeature {
                id: t.local_id.clone(),
                label: tasks::text(&t.payload, "name").into(),
                latitude: t.payload["latitude"].as_f64().unwrap(),
                longitude: t.payload["longitude"].as_f64().unwrap(),
            })
            .collect();
        Ok(q)
    }
    fn check(&self, question: &Question, selected: &str) -> Result<bool, String> {
        if !question.point_features.iter().any(|p| p.id == selected) {
            return Err("Unbekannter Ort.".into());
        }
        Ok(question.expected == selected)
    }
}
