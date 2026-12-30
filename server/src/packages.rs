use crate::tasks::{self, OptionChoice, Question, Task, TaskHandler, text};
use anyhow::{Context, Result, ensure};
use rand::seq::SliceRandom;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{Sqlite, Transaction};
use std::{
    collections::{HashMap, HashSet},
    io::{Cursor, Read},
    sync::LazyLock,
};

pub const ORIGINALS: [(&str, &[u8]); 5] = [
    ("pack-usa", include_bytes!("../data/packages/usa.zip")),
    ("pack-bayern", include_bytes!("../data/packages/bayern.zip")),
    ("pack-mv", include_bytes!("../data/packages/mv.zip")),
    ("pack-faroe", include_bytes!("../data/packages/faroe.zip")),
    ("pack-gb", include_bytes!("../data/packages/gb.zip")),
];
pub struct Package {
    pub document: Value,
    pub catalog: Value,
    tasks: Vec<(String, Value)>,
}
static BUILTINS: LazyLock<Vec<Package>> = LazyLock::new(|| {
    ORIGINALS
        .iter()
        .map(|(id, bytes)| parse(bytes, id, true).expect("Invalid built-in package"))
        .collect()
});

fn valid(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}
fn list<'a>(v: &'a Value, k: &str) -> Result<&'a Vec<Value>> {
    v[k].as_array()
        .filter(|a| !a.is_empty())
        .context("Leere oder fehlende Liste")
}
fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 500)
        .with_context(|| format!("Ungültiges Feld {k}"))
}
fn number(s: &str) -> Result<f64> {
    let n = s.parse::<f64>()?;
    ensure!(n.abs() < 1e7, "Koordinate außerhalb des Bereichs");
    Ok(n)
}
// Extract only the shape data that the SVG format allows. Never serve the uploaded XML.
fn shapes(xml: &str) -> Result<(Vec<f64>, HashMap<String, Value>)> {
    let doc = roxmltree::Document::parse(xml)?;
    let root = doc.root_element();
    ensure!(
        root.has_tag_name("svg") && root.attributes().all(|a| a.name() == "viewBox"),
        "Ungültige SVG-Karte"
    );
    let bounds = root
        .attribute("viewBox")
        .context("viewBox fehlt")?
        .split_whitespace()
        .map(number)
        .collect::<Result<Vec<_>>>()?;
    ensure!(
        bounds.len() == 4 && bounds[2] > 0. && bounds[3] > 0.,
        "Ungültige Kartengröße"
    );
    let mut shapes = HashMap::new();
    for n in root.descendants().skip(1).filter(|n| n.is_element()) {
        ensure!(
            n.parent() == Some(root)
                && n.attributes()
                    .all(|a| matches!(a.name(), "id" | "d" | "cx" | "cy")),
            "Unzulässiges SVG"
        );
        let id = n.attribute("id").context("ID fehlt")?;
        let shape = match n.tag_name().name() {
            "path" => {
                let d = n.attribute("d").context("Pfad fehlt")?;
                ensure!(
                    d.starts_with(['M', 'm'])
                        && d.bytes().filter(u8::is_ascii_digit).take(2).count() == 2
                        && d.bytes().all(|c| c.is_ascii_digit()
                            || b"MmZzLlHhVvCcSsQqTtAaEe., +-\n\t\r".contains(&c)),
                    "Ungültiger Pfad"
                );
                json!({"d":d})
            }
            "circle" => {
                json!({"x":number(n.attribute("cx").context("cx")?)?,"y":number(n.attribute("cy").context("cy")?)?})
            }
            _ => anyhow::bail!("Unzulässiges SVG-Element"),
        };
        ensure!(
            shapes.insert(id.to_string(), shape).is_none(),
            "Doppelte Form"
        );
    }
    Ok((bounds, shapes))
}
pub fn parse(bytes: &[u8], id: &str, builtin: bool) -> Result<Package> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    ensure!(zip.len() <= 1002, "Zu viele Dateien");
    let mut files = HashMap::new();
    let mut remaining = 64 * 1024 * 1024;
    for i in 0..zip.len() {
        let f = zip.by_index(i)?;
        let name = f.name().to_owned();
        ensure!(
            name.len() < 128
                && f.enclosed_name().is_some()
                && !name.contains(['/', '\\'])
                && !files.contains_key(&name),
            "Ungültiger Dateiname"
        );
        let mut data = vec![];
        f.take(remaining.min(12 * 1024 * 1024) + 1)
            .read_to_end(&mut data)?;
        ensure!(
            data.len() as u64 <= remaining.min(12 * 1024 * 1024),
            "Paket zu groß"
        );
        remaining -= data.len() as u64;
        files.insert(name, data);
    }
    let mut doc: Value = serde_json::from_slice(
        &files
            .remove("manifest.json")
            .context("manifest.json fehlt")?,
    )?;
    ensure!(
        doc["schema_version"] == 1 && valid(text(&doc, "id")),
        "Ungültiges Manifest"
    );
    let (bounds, mut shapes) = shapes(std::str::from_utf8(
        &files.remove("map.svg").context("map.svg fehlt")?,
    )?)?;
    doc["bounds"] = json!(bounds);
    let version = format!("{:x}", Sha256::digest(bytes));
    let mut ids = HashSet::new();
    let mut layers = HashSet::new();
    let mut count = 0;
    let mut images = HashSet::new();
    for layer in doc["layers"].as_array_mut().context("Ebenen fehlen")? {
        ensure!(layer.is_object(), "Ungültige Ebene");
        let kind = field(layer, "kind")?.to_owned();
        field(layer, "label")?;
        ensure!(
            matches!(kind.as_str(), "area" | "line" | "point")
                && valid(text(layer, "id"))
                && layers.insert(text(layer, "id").to_owned()),
            "Ungültige Ebene"
        );
        for item in layer["items"]
            .as_array_mut()
            .filter(|a| !a.is_empty())
            .context("Leere Ebene")?
        {
            let key = field(item, "id")?.to_owned();
            ensure!(
                valid(&key) && ids.insert(key.clone()) && ids.len() <= 5000,
                "Ungültige oder doppelte ID"
            );
            field(item, "name")?;
            ensure!(
                item["length_km"].is_null() || item["length_km"].as_f64().is_some_and(|n| n > 0.0),
                "Länge in Kilometern muss positiv sein"
            );
            ensure!(
                item["elevation_m"].is_null() || item["elevation_m"].is_i64(),
                "Höhe in ganzen Metern erwartet"
            );
            if ["population", "population_year", "population_area"]
                .iter()
                .any(|key| !item[key].is_null())
            {
                ensure!(
                    matches!(
                        item["population"].as_u64(),
                        Some(10..=9_007_199_254_740_991)
                    ) && matches!(item["population_year"].as_u64(), Some(1000..=9999)),
                    "Ungültige Einwohnerzahl oder Jahresangabe"
                );
                if !item["population_area"].is_null() {
                    field(item, "population_area")?;
                }
            }
            if !item["geometry"].is_null() {
                crate::geography::validate_geometry(&item["geometry"], &mut count)
                    .map_err(anyhow::Error::msg)?;
                ensure!(
                    match text(&item["geometry"], "type").trim_start_matches("Multi") {
                        "Point" => kind == "point",
                        "LineString" => kind == "line",
                        "Polygon" => kind == "area",
                        _ => false,
                    },
                    "Geometrie passt nicht zur Ebene"
                );
                item["shape"] = Value::Null;
            } else {
                let shape = shapes.remove(&key).context("Kartenform fehlt")?;
                ensure!(shape["x"].is_number() == (kind == "point"), "Falsche Form");
                item["shape"] = shape;
            }
            for k in ["description", "answer", "wikipedia_url", "image"] {
                ensure!(
                    item[k].is_null() || item[k].as_str().is_some_and(|s| s.len() <= 4096),
                    "Ungültige Zusatzdaten"
                );
            }
            if let Some(link) = item["wikipedia_url"].as_str() {
                ensure!(link.starts_with("https://"), "Ungültiger Link");
            }
            if let Some(name) = item["image"].as_str() {
                ensure!(
                    name.rsplit_once('.')
                        .is_some_and(|(stem, ext)| valid(stem)
                            && matches!(ext, "jpg" | "jpeg" | "png" | "webp")),
                    "Ungültiger Bildname"
                );
                if !images.insert(name.to_owned()) {
                    continue;
                }
                let data = files.get(name).context("Bild fehlt")?;
                ensure!(
                    matches!(
                        image::guess_format(data)?,
                        image::ImageFormat::Png
                            | image::ImageFormat::Jpeg
                            | image::ImageFormat::WebP
                    ),
                    "Unzulässiges Bild"
                );
                let (w, h) = image::ImageReader::new(Cursor::new(data))
                    .with_guessed_format()?
                    .into_dimensions()?;
                ensure!(u64::from(w) * u64::from(h) <= 16000000, "Bild zu groß");
            }
        }
    }
    ensure!(
        images.len() == files.len()
            && shapes.is_empty()
            && (doc["credits"].is_null() || doc["credits"].is_string())
            && (doc["map_credit"].is_null() || field(&doc, "map_credit").is_ok()),
        "Ungültige Karte oder Quellen"
    );
    let mut modes = HashSet::new();
    let mut payload_size = 0;
    let mut tasks = vec![];
    let mut topics = vec![];
    let title = field(&doc, "title")?;
    for m in list(&doc, "modes")? {
        let mode = field(m, "id")?;
        let format = field(m, "format")?;
        ensure!(
            valid(mode) && modes.insert(mode) && modes.len() <= 64,
            "Ungültiger Modus"
        );
        ensure!(
            format == "mixed" || m["members"].is_null(),
            "Nur gemischte Modi dürfen Mitglieder haben"
        );
        topics.push(
            json!({"id":mode,"label":field(m,"label")?,"worldwide":true,"members":m["members"]}),
        );
        if format == "mixed" {
            continue;
        }
        ensure!(
            matches!(
                format,
                "map" | "text" | "flags" | "photo" | "image_map" | "text_map" | "population"
            ),
            "Unbekannter Modus"
        );
        let layer = list(&doc, "layers")?
            .iter()
            .find(|l| l["id"] == m["layer"])
            .context("Ebene fehlt")?;
        let items = list(layer, "items")?;
        let key = match format {
            "text" | "text_map" => "answer",
            "flags" | "image_map" => "image",
            _ => "name",
        };
        let choice = matches!(format, "text" | "flags" | "photo");
        let mut distinct = HashSet::new();
        for item in items {
            let label = field(item, key)?;
            ensure!(!choice || distinct.insert(label), "Doppelte Antwort");
            if format == "photo" {
                field(item, "image")?;
            }
            let groups = if format == "text" && !item["groups"].is_null() {
                let groups = list(item, "groups")?;
                let mut seen = HashSet::from([label]);
                ensure!(
                    groups.len() == 3
                        && groups
                            .iter()
                            .all(|g| g.as_array().is_some_and(|a| !a.is_empty()
                                && a.len() <= 100
                                && a.iter().all(|v| v.as_str().is_some_and(|s| !s
                                    .trim()
                                    .is_empty()
                                    && s.len() < 200
                                    && seen.insert(s))))),
                    "Ungültige Antwortgruppen"
                );
                item["groups"].clone()
            } else {
                ensure!(
                    !choice || items.len() >= 4,
                    "Mindestens vier Optionen erforderlich"
                );
                Value::Null
            };
            let target = text(item, "id");
            let mut prompt = field(m, "prompt")?.to_owned();
            let name = if format == "population" {
                ensure!(item["population"].is_number(), "Einwohnerzahl fehlt");
                prompt = prompt.replace("{population_year}", &item["population_year"].to_string());
                item["population_area"]
                    .as_str()
                    .unwrap_or(text(item, "name"))
            } else {
                text(item, "name")
            };
            let prompt = prompt
                .replace("{name}", name)
                .replace("{answer}", text(item, "answer"));
            let image = if matches!(format, "photo" | "image_map") {
                item["image"].clone()
            } else {
                Value::Null
            };
            ensure!(tasks.len() < 10000, "Zu viele Aufgaben");
            payload_size += groups.to_string().len()
                + prompt.len()
                + text(item, "description").len()
                + text(item, "wikipedia_url").len();
            ensure!(payload_size < 16000000, "Zu viele Aufgabendaten");
            let mut payload = json!({
                "mode": mode, "topic_label": format!("{title} · {}", text(m, "label")),
                "target": target, "name": name, "prompt": prompt, "answer": label,
                "groups": groups, "description": item["description"], "wikipedia_url": item["wikipedia_url"],
                "package": {
                    "id": id, "version": version, "layer": layer["id"], "format": format,
                    "image": image, "highlight": m["highlight"] == true
                }
            });
            if format == "population" {
                payload["population"] = item["population"].clone();
                payload["population_year"] = item["population_year"].clone();
            }
            tasks.push((format!("{mode}:{target}"), payload));
        }
    }
    for m in list(&doc, "modes")?
        .iter()
        .filter(|m| m["format"] == "mixed")
    {
        let mut seen = HashSet::new();
        for member in list(m, "members")? {
            ensure!(
                seen.insert(member) && tasks.iter().any(|(_, t)| t["mode"] == *member),
                "Ungültiger Mix"
            );
        }
    }
    let catalog = json!({"id":id,"title":title,"builtin":builtin,"editable":false,"task_type":"package","answer_style":"multiple_choice","items":[],"quiz_ready":true,"quiz_topics":topics,"package":{"id":id,"version":version}});
    Ok(Package {
        catalog,
        document: doc,
        tasks,
    })
}

// Ignore information card details when comparing maps for quiz progress.
// Changes to population prompts and answers are checked per task below.
fn base_document(mut document: Value) -> Value {
    document["credits"] = Value::Null;
    if let Some(modes) = document["modes"].as_array_mut() {
        modes.retain(|m| m["format"] != "population");
    }
    for layer in document["layers"].as_array_mut().into_iter().flatten() {
        for item in layer["items"].as_array_mut().into_iter().flatten() {
            for key in [
                "image",
                "elevation_m",
                "length_km",
                "population",
                "population_year",
                "population_area",
            ] {
                item[key] = Value::Null;
            }
        }
    }
    document
}

pub async fn install(
    tx: &mut Transaction<'_, Sqlite>,
    p: &Package,
    archive: Option<&[u8]>,
) -> Result<(), sqlx::Error> {
    let id = text(&p.catalog, "id");
    let version = text(&p.catalog["package"], "version");
    let same_base = if archive.is_none()
        && p.tasks.iter().all(|(_, task)| {
            matches!(
                text(&task["package"], "format"),
                "map" | "text" | "population"
            )
        }) {
        sqlx::query_scalar::<_, String>(
            "SELECT document FROM packages JOIN package_snapshots USING(id, version) WHERE id=?",
        )
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .and_then(|doc| serde_json::from_str::<Value>(&doc).ok())
        .is_some_and(|old| base_document(old) == base_document(p.document.clone()))
    } else {
        false
    };
    sqlx::query("INSERT INTO collections(id,title,builtin) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET deleted=0,title=excluded.title").bind(id).bind(text(&p.catalog,"title")).bind(archive.is_none()).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO packages VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,catalog=excluded.catalog")
        .bind(id)
        .bind(version)
        .bind(p.catalog.to_string())
        .execute(&mut **tx).await?;
    let archive = archive.unwrap_or_else(|| ORIGINALS.iter().find(|(k, _)| *k == id).unwrap().1);
    sqlx::query("INSERT OR IGNORE INTO package_snapshots VALUES(?,?,?,?)")
        .bind(id)
        .bind(version)
        .bind(p.document.to_string())
        .bind(archive)
        .execute(&mut **tx)
        .await?;
    sqlx::query("UPDATE tasks SET active=0 WHERE collection_id=?")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    for (local, data) in &p.tasks {
        sqlx::query(
            "INSERT INTO tasks(id,collection_id,local_id,kind,payload) VALUES(?,?,?,'package',?)
            ON CONFLICT(id) DO UPDATE SET active=1, payload=excluded.payload,
            version=tasks.version+CASE WHEN ? THEN
                json_remove(tasks.payload,'$.package.version') <> json_remove(excluded.payload,'$.package.version')
            ELSE tasks.payload<>excluded.payload END",
        )
        .bind(format!("{id}:{local}"))
        .bind(id)
        .bind(local)
        .bind(data.to_string())
        .bind(same_base)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}
pub async fn seed(tx: &mut Transaction<'_, Sqlite>) -> Result<(), sqlx::Error> {
    for p in BUILTINS.iter() {
        if sqlx::query_scalar::<_, i64>("SELECT count(*) FROM packages WHERE id=? AND version=?")
            .bind(text(&p.catalog, "id"))
            .bind(text(&p.catalog["package"], "version"))
            .fetch_one(&mut **tx)
            .await?
            == 0
        {
            install(tx, p, None).await?;
        }
    }
    Ok(())
}
pub fn select(
    pool: &[Task],
    catalog: &Value,
    topic: Option<&str>,
    count: usize,
) -> Result<Vec<Task>, String> {
    let modes = catalog["quiz_topics"].as_array().unwrap();
    let m = modes
        .iter()
        .find(|m| topic.map_or(*m == &modes[0], |s| m["id"] == s))
        .ok_or("Unbekannter Modus")?;
    let mut buckets: Vec<Vec<_>> = m["members"]
        .as_array()
        .cloned()
        .unwrap_or_else(|| vec![m["id"].clone()])
        .iter()
        .map(|member| {
            let mut items: Vec<_> = pool
                .iter()
                .filter(|t| t.collection_id == catalog["id"] && t.payload["mode"] == *member)
                .collect();
            items.shuffle(&mut rand::rng());
            items
        })
        .collect();
    buckets.shuffle(&mut rand::rng());
    let mut result = vec![];
    while result.len() < count && buckets.iter().any(|b| !b.is_empty()) {
        for b in &mut buckets {
            if let Some(t) = b.pop() {
                result.push(t.clone());
                if result.len() == count {
                    break;
                }
            }
        }
    }
    Ok(result)
}
pub struct Regional;
impl TaskHandler for Regional {
    fn validate(&self, p: &Value) -> Result<(), String> {
        if p["package"].is_object() {
            Ok(())
        } else {
            Err("Paket fehlt".into())
        }
    }
    fn generate(&self, t: &Task, pool: &[Task]) -> Result<Question, String> {
        let mut q = tasks::base(t);
        let p = &t.payload;
        q.prompt = text(p, "prompt").to_owned();
        let peers = pool
            .iter()
            .filter(|o| o.collection_id == t.collection_id && o.payload["mode"] == p["mode"]);
        let format = text(&p["package"], "format");
        q.answer_label = text(p, "name").to_owned();
        if format == "population" {
            let population = p["population"].as_f64().ok_or("Einwohnerzahl fehlt.")?;
            tasks::population_choices(&mut q, population, text(p, "name"), &p["population_year"]);
        } else if matches!(format, "text" | "flags" | "photo") {
            let mut labels = vec![];
            if let Some(groups) = p["groups"].as_array() {
                for g in groups {
                    let mut choices = g.as_array().unwrap().clone();
                    choices.shuffle(&mut rand::rng());
                    labels.push(choices[0].as_str().unwrap().to_owned());
                }
            } else {
                labels.extend(
                    peers
                        .filter(|o| o.id != t.id)
                        .map(|o| text(&o.payload, "answer").to_owned()),
                );
                labels.shuffle(&mut rand::rng());
                labels.truncate(3);
            }
            if format == "text" {
                q.answer_label = format!("{} – {}", q.answer_label, text(p, "answer"));
            }
            labels.push(text(p, "answer").to_owned());
            for label in labels {
                let id = uuid::Uuid::new_v4().to_string();
                q.expected = id.clone();
                q.options.push(OptionChoice { id, label });
            }
            q.options.shuffle(&mut rand::rng());
        } else {
            q.expected = text(p, "target").to_owned();
            q.geo_ids = peers
                .map(|o| text(&o.payload, "target").to_owned())
                .collect();
        }
        Ok(q)
    }
    fn check(&self, q: &Question, s: &str) -> Result<bool, String> {
        if q.options.iter().any(|o| o.id == s) || q.geo_ids.iter().any(|id| id == s) {
            Ok(q.expected == s)
        } else {
            Err("Ungültige Auswahl".into())
        }
    }
}
pub fn original(id: &str) -> Option<&'static Package> {
    BUILTINS.iter().find(|p| p.catalog["id"] == id)
}
#[test]
fn builtins() {
    assert_eq!(BUILTINS[0].tasks.len(), 242);
    assert_eq!(BUILTINS[1].tasks.len(), 166);
}

#[test]
fn gb_has_complete_map_and_capital_questions() {
    let package = original("pack-gb").unwrap();
    assert_eq!(package.tasks.len(), 116);
    let credits = text(&package.document, "credits");
    let cities = &package.document["layers"][1];
    assert_eq!(cities["id"], "city");
    for city in list(cities, "items").unwrap() {
        let id = text(city, "id");
        if matches!(id, "city-aberystwyth" | "city-fort-william") {
            continue;
        }
        assert_eq!(city["image"], format!("{id}.png"));
        assert!(credits.contains(&format!("\n{} ", text(city, "name"))));
    }
    let rivers = &package.document["layers"][2];
    assert_eq!(rivers["id"], "river");
    for river in list(rivers, "items").unwrap() {
        assert!(river["length_km"].as_u64().is_some_and(|km| km > 0));
    }
    for id in ["mountain", "sight"] {
        let layer = list(&package.document, "layers")
            .unwrap()
            .iter()
            .find(|layer| layer["id"] == id)
            .unwrap();
        for item in list(layer, "items").unwrap() {
            if id == "mountain" {
                assert!(item["elevation_m"].as_u64().is_some_and(|m| m > 0));
            }
            assert_eq!(item["image"], format!("{}.jpg", text(item, "id")));
            assert!(credits.contains(&format!("\n{} · ", text(item, "name"))));
        }
    }
    assert!(
        package
            .tasks
            .iter()
            .all(|(_, task)| task["package"]["image"].is_null())
    );
    for (mode, count) in [
        ("map", 3),
        ("capital", 3),
        ("city", 30),
        ("population", 30),
        ("river", 15),
        ("mountain", 15),
        ("sight", 20),
    ] {
        let questions = package.tasks.iter().filter(|(_, t)| t["mode"] == mode);
        assert_eq!(questions.count(), count, "{mode}");
    }
    for (country, capital) in [
        ("england", "London"),
        ("schottland", "Edinburgh"),
        ("wales", "Cardiff"),
    ] {
        let key = format!("capital:map-{country}");
        let (_, question) = package.tasks.iter().find(|(id, _)| id == &key).unwrap();
        assert_eq!(question["answer"], capital);
        assert_eq!(question["package"]["highlight"], true);
    }
}

#[test]
fn gb_population_choices_are_distinct_and_rounded() {
    let gb = original("pack-gb").unwrap();
    assert_eq!(list(&gb.document, "modes").unwrap().len(), 8);
    for (id, payload) in gb.tasks.iter().filter(|(_, p)| p["mode"] == "population") {
        let task = Task {
            id: format!("pack-gb:{id}"),
            local_id: id.clone(),
            kind: "package".into(),
            collection_id: "pack-gb".into(),
            version: 1,
            payload: payload.clone(),
        };
        let q = Regional.generate(&task, &[]).unwrap();
        assert_eq!(q.options.len(), 4);
        assert_eq!(
            q.options
                .iter()
                .map(|o| &o.label)
                .collect::<HashSet<_>>()
                .len(),
            4
        );
        let answer = q.options.iter().find(|o| o.id == q.expected).unwrap();
        assert!(q.prompt.contains(&payload["population_year"].to_string()));
        match id.as_str() {
            "population:city-london" => {
                assert_eq!(answer.label, "8800000");
                assert_eq!(
                    q.answer_label,
                    "Greater London: ca. 8.800.000 Einwohner (2021)"
                );
            }
            "population:city-brighton" => assert_eq!(answer.label, "280000"),
            "population:city-fort-william" => assert_eq!(answer.label, "5600"),
            _ => {}
        }
    }
}

#[test]
fn faroe_has_all_map_layers_and_photo_targets() {
    let package = original("pack-faroe").unwrap();
    assert_eq!(package.catalog["title"], "Färöer-Inseln");
    let layers = package.document["layers"].as_array().unwrap();
    for (layer, (id, count)) in layers
        .iter()
        .zip([("island", 18), ("place", 13), ("sight", 9)])
    {
        assert_eq!(layer["id"], id);
        let items = layer["items"].as_array().unwrap();
        assert_eq!(items.len(), count);
        for item in items {
            if id == "island" {
                assert!(text(&item["shape"], "d").ends_with('Z'));
            } else {
                assert!(item["shape"]["x"].is_number());
                assert!(item["shape"]["y"].is_number());
            }
            if id == "sight" {
                assert!(text(item, "image").ends_with(".jpg"));
            }
        }
    }
    assert_eq!(layers.len(), 3);
    assert_eq!(package.document["modes"].as_array().unwrap().len(), 5);
    assert_eq!(package.tasks.len(), 49);
}

#[test]
fn mv_has_complete_learning_and_quiz_content() {
    let package = original("pack-mv").unwrap();
    assert_eq!(package.catalog["title"], "Mecklenburg-Vorpommern");
    assert_eq!(package.tasks.len(), 141);
    let credits = text(&package.document, "credits");
    for layer in package.document["layers"].as_array().unwrap() {
        for item in layer["items"].as_array().unwrap() {
            assert!(!text(item, "description").is_empty());
            assert!(text(item, "wikipedia_url").starts_with("https://de.wikipedia.org/wiki/"));
            if layer["id"] == "map" {
                assert!(!text(item, "answer").is_empty());
            }
            let extension = if layer["id"] == "city" { "png" } else { "jpg" };
            assert_eq!(item["image"], format!("{}.{extension}", text(item, "id")));
            assert!(credits.contains(text(item, "name")));
        }
    }
}

#[test]
fn mv_warnow_runs_continuously_from_grebbin_to_warnemuende() {
    let package = original("pack-mv").unwrap();
    let warnow = list(&package.document, "layers")
        .unwrap()
        .iter()
        .find(|layer| layer["id"] == "river")
        .and_then(|layer| list(layer, "items").ok())
        .and_then(|items| items.iter().find(|item| item["id"] == "river-warnow"))
        .unwrap();
    let path = text(&warnow["shape"], "d");
    // Grebbin and the Baltic Sea outlet in the package's map coordinates.
    assert_eq!(path.split_whitespace().next(), Some("M363.4,531.7"));
    assert_eq!(path.split_whitespace().last(), Some("437.2,238.1"));
    assert_eq!(path.matches(['M', 'm']).count(), 1);
}

#[test]
fn rejects_active_or_ambiguous_shapes() {
    for element in [
        "<script/>",
        r#"<path id="a" d="M1 2" onclick="run()"/>"#,
        r#"<circle id="a" cx="NaN" cy="2"/>"#,
        r#"<circle id="a" cx="1" cy="2"/><path id="a" d="M1 2"/>"#,
    ] {
        assert!(shapes(&format!(r#"<svg viewBox="0 0 20 20">{element}</svg>"#)).is_err());
    }
}

#[test]
fn balanced_mix_and_separate_review_targets() {
    let p = &BUILTINS[1];
    let pool: Vec<_> = p
        .tasks
        .iter()
        .map(|(local, payload)| Task {
            id: format!("pack-bayern:{local}"),
            local_id: local.clone(),
            kind: "package".into(),
            collection_id: "pack-bayern".into(),
            version: 1,
            payload: payload.clone(),
        })
        .collect();
    let mix = select(&pool, &p.catalog, Some("mix"), 10).unwrap();
    let mut counts = HashMap::new();
    for t in &mix {
        *counts.entry(text(&t.payload, "mode")).or_insert(0) += 1;
    }
    assert_eq!(counts.len(), 7);
    assert!(counts.values().all(|n| *n <= 2));
    assert_eq!(mix.iter().map(|t| &t.id).collect::<HashSet<_>>().len(), 10);
    let sight = pool.iter().find(|t| t.payload["mode"] == "sight").unwrap();
    let photo = pool
        .iter()
        .find(|t| t.payload["mode"] == "photo" && t.payload["target"] == sight.payload["target"])
        .unwrap();
    assert_ne!(sight.id, photo.id);
    let q = Regional.generate(photo, &pool).unwrap();
    assert!(q.public()["package"]["target"].is_null());
    assert!(Regional.check(&q, &q.expected).unwrap());
    assert!(Regional.check(&q, "invalid").is_err());
}
