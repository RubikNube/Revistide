//! Editable, geographic-coordinate content shared by learning and quizzes.
use crate::tasks::{self, Question, Task, TaskHandler};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{Row, Sqlite, Transaction};
use std::collections::{HashMap, HashSet};

static BASELINES: std::sync::LazyLock<Vec<(String, Value)>> = std::sync::LazyLock::new(|| {
    serde_json::from_str(include_str!("../data/geography/bundled.json"))
        .expect("valid bundled geography manifest")
});
pub fn baseline(topic: &str) -> Option<Value> {
    BASELINES
        .iter()
        .find(|(id, _)| id == topic)
        .map(|(_, document)| document.clone())
}
pub fn defaults() -> Value {
    json!({"style":{"color":"#7c76c7","point_symbol":"circle","line_width":3.5,"fill_opacity":0.35},"render_plane":"above_land","order":10,"include_in_mixed":false,"worldwide":false,"fields":[]})
}
pub fn settings(input: Option<&Value>) -> Result<Value, String> {
    let mut result = defaults();
    if let Some(input) = input {
        let values = input
            .as_object()
            .ok_or("Darstellung muss ein Objekt sein.")?;
        for (key, value) in values {
            if key == "style" {
                for (key, value) in value.as_object().ok_or("Stil muss ein Objekt sein.")? {
                    if result["style"].get(key).is_none() {
                        return Err("Unbekannte Stileinstellung.".into());
                    }
                    result["style"][key] = value.clone();
                }
            } else {
                if result.get(key).is_none() {
                    return Err("Unbekannte geografische Einstellung.".into());
                }
                result[key] = value.clone();
            }
        }
    }
    let color = result["style"]["color"].as_str().ok_or("Farbe fehlt.")?;
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..].bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err("Farbe muss #RRGGBB sein.".into());
    }
    if !["circle", "triangle", "square", "diamond"]
        .contains(&result["style"]["point_symbol"].as_str().unwrap_or(""))
    {
        return Err("Unbekanntes Punktsymbol.".into());
    }
    for (key, min, max) in [("line_width", 1.0, 12.0), ("fill_opacity", 0.0, 1.0)] {
        if !result["style"][key]
            .as_f64()
            .is_some_and(|n| (min..=max).contains(&n))
        {
            return Err("Ungültiger Linienstil oder Deckkraft.".into());
        }
    }
    if !["above_land", "below_land"].contains(&result["render_plane"].as_str().unwrap_or(""))
        || !result["order"]
            .as_i64()
            .is_some_and(|n| (-1000..=1000).contains(&n))
    {
        return Err("Ungültige Ebenenreihenfolge.".into());
    }
    if !result["include_in_mixed"].is_boolean() || !result["worldwide"].is_boolean() {
        return Err("Quiz-Einstellungen müssen Wahrheitswerte sein.".into());
    }
    let fields = result["fields"]
        .as_array()
        .ok_or("Eigenschaften müssen eine Liste sein.")?;
    if fields.len() > 40 {
        return Err("Maximal 40 beschreibende Felder.".into());
    }
    let mut keys = HashSet::new();
    for f in fields {
        let key = f["key"]
            .as_str()
            .ok_or("Eigenschaft benötigt einen Schlüssel.")?;
        if key.is_empty()
            || key.len() > 100
            || !key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            || !keys.insert(key)
            || !f["label"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 100)
            || f["unit"].as_str().is_some_and(|s| s.chars().count() > 40)
        {
            return Err("Ungültige oder doppelte Eigenschaft.".into());
        }
    }
    Ok(result)
}
fn position(value: &Value, count: &mut usize) -> Result<(), String> {
    *count += 1;
    if *count > 250_000 {
        return Err("Zu viele Koordinaten (maximal 250000 pro Liste).".into());
    }
    let p = value.as_array().ok_or("Koordinate muss eine Liste sein.")?;
    if !(2..=3).contains(&p.len())
        || !p[0].as_f64().is_some_and(|n| (-180.0..=180.0).contains(&n))
        || !p[1].as_f64().is_some_and(|n| (-90.0..=90.0).contains(&n))
        || p.get(2).is_some_and(|n| !n.is_number())
    {
        return Err("GeoJSON benötigt gültige Koordinaten [Längengrad, Breitengrad].".into());
    }
    Ok(())
}
fn line(value: &Value, count: &mut usize, ring: bool) -> Result<(), String> {
    let points = value.as_array().ok_or("Koordinatenliste fehlt.")?;
    if points.len() < if ring { 4 } else { 2 } {
        return Err(
            "Linien benötigen zwei Punkte, Polygonringe mindestens vier einschließlich Endpunkt."
                .into(),
        );
    }
    if ring && points.first() != points.last() {
        return Err("Polygonringe müssen geschlossen sein.".into());
    }
    for p in points {
        position(p, count)?;
    }
    Ok(())
}
fn polygon(value: &Value, count: &mut usize) -> Result<(), String> {
    let rings = value
        .as_array()
        .filter(|v| !v.is_empty())
        .ok_or("Polygon benötigt einen Außenring.")?;
    for ring in rings {
        line(ring, count, true)?;
    }
    Ok(())
}
pub fn validate_geometry(g: &Value, count: &mut usize) -> Result<(), String> {
    let c = &g["coordinates"];
    match g["type"].as_str().unwrap_or("") {
        "Point"=>position(c,count),
        "MultiPoint"=>{for p in c.as_array().filter(|v|!v.is_empty()).ok_or("Leere Punktliste.")? {position(p,count)?;} Ok(())},
        "LineString"=>line(c,count,false),
        "MultiLineString"=>{for p in c.as_array().filter(|v|!v.is_empty()).ok_or("Leere Linienliste.")? {line(p,count,false)?;}Ok(())},
        "Polygon"=>polygon(c,count),
        "MultiPolygon"=>{for p in c.as_array().filter(|v|!v.is_empty()).ok_or("Leere Polygonliste.")? {polygon(p,count)?;}Ok(())},
        _=>Err("Unterstützt werden Point, MultiPoint, LineString, MultiLineString, Polygon und MultiPolygon.".into())
    }
}
pub fn normalize_feature(mut f: Value, count: &mut usize) -> Result<Value, String> {
    if f["type"] != "Feature" {
        return Err("Eintrag muss ein GeoJSON-Feature sein.".into());
    }
    if f["id"].is_null() {
        f["id"] = json!(uuid::Uuid::new_v4().to_string());
    }
    if f["id"].is_number() {
        f["id"] = json!(f["id"].to_string());
    }
    let id = f["id"].as_str().ok_or("Feature-ID muss Text sein.")?;
    if id.trim().is_empty() || id.chars().count() > 100 {
        return Err("Feature-ID muss 1–100 Zeichen enthalten.".into());
    }
    validate_geometry(&f["geometry"], count)?;
    let props = f["properties"]
        .as_object_mut()
        .ok_or("Feature benötigt Eigenschaften.")?;
    let name = props
        .get("name")
        .and_then(Value::as_str)
        .ok_or("Feature benötigt properties.name. Bitte beim Import ein Namensfeld zuordnen.")?;
    if name.trim().is_empty() || name.chars().count() > 500 {
        return Err("Name muss 1–500 Zeichen enthalten.".into());
    }
    props.insert("name".into(), json!(name.trim()));
    for key in ["question", "description", "wikipedia_url", "region"] {
        if let Some(value) = props.get(key) {
            if value.is_null() || value.as_str().is_some_and(|s| s.trim().is_empty()) {
                props.remove(key);
                continue;
            }
            let text = value
                .as_str()
                .ok_or("Frage, Beschreibung, Link und Region müssen Text sein.")?;
            if text.chars().count() > 2000
                || (key == "wikipedia_url" && !tasks::valid_wikipedia(text))
                || (key == "region" && !crate::world::CONTINENTS.contains(&text))
            {
                return Err("Ungültige Beschreibung, Frage, Wikipedia-Adresse oder Region.".into());
            }
        }
    }
    Ok(f)
}
pub fn point_feature(p: &Value) -> Value {
    let mut props = json!({"name":p["name"]});
    for key in ["question", "description", "wikipedia_url"] {
        if !p[key].is_null() {
            props[key] = p[key].clone();
        }
    }
    if !p["continent"].is_null() {
        props["region"] = p["continent"].clone();
    }
    json!({"type":"Feature","id":p["id"],"geometry":{"type":"Point","coordinates":[p["longitude"],p["latitude"]]},"properties":props})
}
pub fn normalize_document(mut input: Value) -> Result<Value, String> {
    if input["type"] == "FeatureCollection" {
        input = json!({"schema_version":2,"task_type":"geographic","title":input["title"].as_str().unwrap_or("Geografische Liste"),"geography":input.get("geography").cloned().unwrap_or_else(defaults),"items":input["features"]});
    }
    if input["task_type"] == "point_location" {
        if input["schema_version"] != 1
            || input
                .get("answer_style")
                .is_some_and(|s| s != "multiple_choice")
        {
            return Err("Unbekannte Formatversion oder Antwortstil.".into());
        }
        for item in input["items"].as_array().ok_or("Ortsliste fehlt.")? {
            crate::locations::POINT.validate(item)?;
            let id = item["id"].as_str().unwrap_or_default();
            if id.is_empty()
                || id.len() > 100
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
            {
                return Err("Ungültige ID im alten Punktformat.".into());
            }
        }

        let items = input["items"]
            .as_array()
            .ok_or("Ortsliste fehlt.")?
            .iter()
            .map(point_feature)
            .collect::<Vec<_>>();
        input["items"] = json!(items);
        input["task_type"] = json!("geographic");
        input["schema_version"] = json!(2);
    }
    if input["task_type"] != "geographic" || input["schema_version"] != 2 {
        return Err("Unbekanntes geografisches Format.".into());
    }
    if !input["title"]
        .as_str()
        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 200)
    {
        return Err("Titel muss 1–200 Zeichen enthalten.".into());
    }
    if !input["cover_image"].is_null() && !input["cover_image"].is_string() {
        return Err("Titelbild muss Text oder null sein.".into());
    }
    crate::covers::validate(input["cover_image"].as_str())?;
    let config = settings(input.get("geography"))?;
    let mut count = 0;
    let mut ids = HashSet::new();
    let items = input["items"]
        .as_array()
        .filter(|v| v.len() <= 5000)
        .ok_or("Maximal 5000 geografische Einträge.")?
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let feature = normalize_feature(f.clone(), &mut count)
                .map_err(|e| format!("Eintrag {}: {e}", i + 1))?;
            if !ids.insert(feature["id"].as_str().unwrap().to_owned()) {
                return Err("Feature-ID doppelt vorhanden.".into());
            }
            Ok(feature)
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(
        json!({"schema_version":2,"task_type":"geographic","title":input["title"].as_str().unwrap().trim(),"cover_image":input["cover_image"],"geography":config,"items":items}),
    )
}
pub fn dataset(items: &[Value], config: &Value) -> Value {
    let mut features = items.to_vec();
    features.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    json!({"type":"FeatureCollection","features":features,"geography":config})
}
pub fn hash(value: &Value) -> String {
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(value).expect("serializable document"))
    )
}
fn payload(feature: &Value, config: &Value, topic: &str, title: &str, version: &str) -> Value {
    let p = &feature["properties"];
    json!({"id":feature["id"],"name":p["name"],"question":p["question"],"description":p["description"],"wikipedia_url":p["wikipedia_url"],"continent":p["region"],"geometry":feature["geometry"],"feature":feature,"geography":config,"topic":topic,"collection_title":title,"geo_version":version,"include_in_mixed":config["include_in_mixed"],"worldwide":config["worldwide"]})
}
fn material(value: &Value) -> Value {
    json!([value["name"], value["question"], value["geometry"]])
}
fn decode(s: &str) -> Result<Value, sqlx::Error> {
    serde_json::from_str(s).map_err(|e| sqlx::Error::Decode(Box::new(e)))
}
pub async fn save(
    tx: &mut Transaction<'_, Sqlite>,
    id: &str,
    document: &Value,
    origin: Option<&str>,
    migrating: bool,
) -> Result<(), sqlx::Error> {
    let config = &document["geography"];
    let title = document["title"].as_str().unwrap();
    sqlx::query("UPDATE collections SET title=?,cover_image=?,geo_settings=?,deleted=0 WHERE id=?")
        .bind(title)
        .bind(document["cover_image"].as_str())
        .bind(config.to_string())
        .bind(id)
        .execute(&mut **tx)
        .await?;
    let rows = sqlx::query("SELECT id,local_id,payload,active FROM tasks WHERE collection_id=?")
        .bind(id)
        .fetch_all(&mut **tx)
        .await?;
    let mut existing = HashMap::new();
    for row in rows {
        existing.insert(
            row.get::<String, _>("local_id"),
            (
                row.get::<String, _>("id"),
                decode(row.get("payload"))?,
                row.get::<bool, _>("active"),
            ),
        );
    }
    let mut affected = HashSet::new();
    let mut changed = false;
    let topic = origin.unwrap_or(id);
    let items = document["items"].as_array().unwrap();
    let data = dataset(items, config);
    let version = hash(&data);
    let present = items
        .iter()
        .map(|f| f["id"].as_str().unwrap())
        .collect::<HashSet<_>>();
    for (local, (task_id, _, active)) in &existing {
        if *active && !present.contains(local.as_str()) {
            affected.insert(task_id.clone());
            changed = true;
        }
    }
    sqlx::query("UPDATE tasks SET active=0 WHERE collection_id=?")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM geographic_features WHERE collection_id=?")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    for feature in items {
        let local = feature["id"].as_str().unwrap();
        let next = payload(feature, config, topic, title, &version);
        let task_id = existing.get(local).map(|v| v.0.clone()).unwrap_or_else(|| {
            if origin.is_some() {
                format!("world:{local}")
            } else {
                format!("{id}:{local}")
            }
        });
        let material_change = existing
            .get(local)
            .is_some_and(|(_, old, _)| material(old) != material(&next))
            && !migrating;
        if material_change || !existing.get(local).is_some_and(|(_, _, active)| *active) {
            changed = true;
            affected.insert(task_id.clone());
        }
        sqlx::query("INSERT INTO tasks(id,collection_id,local_id,kind,payload) VALUES(?,?,?,'geographic',?) ON CONFLICT(id) DO UPDATE SET collection_id=excluded.collection_id,local_id=excluded.local_id,kind='geographic',payload=excluded.payload,active=1,version=tasks.version+?")
            .bind(&task_id).bind(id).bind(local).bind(next.to_string()).bind(i64::from(material_change)).execute(&mut **tx).await?;
        sqlx::query("INSERT INTO geographic_features(collection_id,local_id,task_id,feature) VALUES(?,?,?,?)").bind(id).bind(local).bind(&task_id).bind(feature.to_string()).execute(&mut **tx).await?;
        if material_change {
            sqlx::query("DELETE FROM reviews WHERE task_id=?")
                .bind(&task_id)
                .execute(&mut **tx)
                .await?;
        }
    }
    sqlx::query("DELETE FROM reviews WHERE task_id IN (SELECT id FROM tasks WHERE collection_id=? AND active=0)").bind(id).execute(&mut **tx).await?;
    if changed && !migrating {
        for row in sqlx::query("SELECT id,state FROM sessions WHERE completed=0")
            .fetch_all(&mut **tx)
            .await?
        {
            let state = decode(row.get("state"))?;
            if state["questions"].as_array().is_some_and(|qs| {
                qs.iter().any(|q| {
                    q["task"]["collection_id"] == id
                        || q["task"]["id"]
                            .as_str()
                            .is_some_and(|key| affected.contains(key))
                })
            }) {
                sqlx::query("UPDATE sessions SET completed=1 WHERE id=?")
                    .bind(row.get::<String, _>("id"))
                    .execute(&mut **tx)
                    .await?;
            }
        }
    }

    sqlx::query(
        "INSERT OR IGNORE INTO geographic_snapshots(collection_id,version,document) VALUES(?,?,?)",
    )
    .bind(id)
    .bind(version)
    .bind(data.to_string())
    .execute(&mut **tx)
    .await?;
    Ok(())
}
pub async fn migrate(tx: &mut Transaction<'_, Sqlite>) -> Result<(), sqlx::Error> {
    for (topic, source) in BASELINES.iter() {
        let id = format!("geo-{topic}");
        if sqlx::query("SELECT id FROM collections WHERE id=?")
            .bind(&id)
            .fetch_optional(&mut **tx)
            .await?
            .is_some()
        {
            continue;
        }
        let document = normalize_document(source.clone()).map_err(sqlx::Error::Protocol)?;
        sqlx::query("INSERT INTO collections(id,title,builtin,bundled_origin) VALUES(?,?,1,?)")
            .bind(&id)
            .bind(document["title"].as_str())
            .bind(topic)
            .execute(&mut **tx)
            .await?;
        save(tx, &id, &document, Some(topic), true).await?;
    }
    let rows=sqlx::query("SELECT c.id,c.title,c.cover_image FROM collections c WHERE c.builtin=0 AND c.geo_settings IS NULL AND EXISTS(SELECT 1 FROM tasks t WHERE t.collection_id=c.id AND t.kind='point_location')").fetch_all(&mut **tx).await?;
    for row in rows {
        let id: String = row.get("id");
        let rows = sqlx::query(
            "SELECT payload,active FROM tasks WHERE collection_id=? AND kind='point_location'",
        )
        .bind(&id)
        .fetch_all(&mut **tx)
        .await?;
        let items = rows
            .iter()
            .filter(|r| r.get::<bool, _>("active"))
            .map(|r| decode(r.get("payload")).map(|p| point_feature(&p)))
            .collect::<Result<Vec<_>, _>>()?;
        let doc=normalize_document(json!({"schema_version":2,"task_type":"geographic","title":row.get::<String,_>("title"),"cover_image":row.get::<Option<String>,_>("cover_image"),"items":items})).map_err(sqlx::Error::Protocol)?;
        // Preserve the deleted flag of previously removed lists.
        let deleted: bool = sqlx::query_scalar("SELECT deleted FROM collections WHERE id=?")
            .bind(&id)
            .fetch_one(&mut **tx)
            .await?;
        save(tx, &id, &doc, None, true).await?;
        if deleted {
            sqlx::query("UPDATE collections SET deleted=1 WHERE id=?")
                .bind(&id)
                .execute(&mut **tx)
                .await?;
            sqlx::query("UPDATE tasks SET active=0 WHERE collection_id=?")
                .bind(&id)
                .execute(&mut **tx)
                .await?;
        }
    }
    Ok(())
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeoReference {
    pub id: String,
    pub version: String,
}
pub struct Geographic;
pub static GEOGRAPHIC: Geographic = Geographic;
impl TaskHandler for Geographic {
    fn validate(&self, p: &Value) -> Result<(), String> {
        normalize_feature(p["feature"].clone(), &mut 0).map(|_| ())
    }
    fn generate(&self, task: &Task, pool: &[Task]) -> Result<Question, String> {
        self.validate(&task.payload)?;
        let mut q = tasks::base(task);
        q.map = Some(tasks::MapReference::current("world", None)?);
        q.prompt = task.payload["question"]
            .as_str()
            .map(String::from)
            .unwrap_or_else(|| format!("Wo liegt {}?", tasks::text(&task.payload, "name")));
        q.answer_label = tasks::text(&task.payload, "name").into();
        q.expected = task.local_id.clone();
        let peers = pool
            .iter()
            .filter(|t| t.collection_id == task.collection_id && t.kind == "geographic")
            .collect::<Vec<_>>();
        let items = if task.payload["geo_version"].is_string() {
            vec![]
        } else {
            peers
                .iter()
                .map(|t| t.payload["feature"].clone())
                .collect::<Vec<_>>()
        };
        q.geo_ids = peers.iter().map(|t| t.local_id.clone()).collect();
        q.geo = Some(GeoReference {
            id: task.collection_id.clone(),
            version: task.payload["geo_version"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| hash(&dataset(&items, &task.payload["geography"]))),
        });
        Ok(q)
    }
    fn check(&self, q: &Question, selected: &str) -> Result<bool, String> {
        if !q.geo_ids.iter().any(|id| id == selected) {
            return Err("Unbekanntes geografisches Ziel.".into());
        }
        Ok(selected == q.expected)
    }
}
pub fn details(payload: &Value) -> Vec<Value> {
    payload["geography"]["fields"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|field| {
            let value = &payload["feature"]["properties"][field["key"].as_str()?];
            if value.is_null() {
                None
            } else {
                Some(json!({"label":field["label"],"value":value,"unit":field["unit"]}))
            }
        })
        .collect()
}
