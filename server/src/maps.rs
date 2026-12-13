//! Trusted map packages shipped with the server. Keep old packages registered
//! when their versions are still referenced by persisted sessions.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    sync::LazyLock,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Feature {
    pub id: String,
    pub label: String,
    pub anchor: Option<[f64; 2]>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Definition {
    pub id: String,
    pub title: String,
    pub features: Vec<Feature>,
    pub viewports: BTreeMap<String, Bounds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
pub struct Map {
    #[serde(flatten)]
    pub definition: Definition,
    pub version: String,
    #[serde(skip)]
    pub svg: &'static str,
}
impl Map {
    pub fn new(metadata: &str, svg: &'static str) -> Result<Self, String> {
        let definition: Definition = serde_json::from_str(metadata).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        hash.update(metadata.as_bytes());
        hash.update([0]);
        hash.update(svg.as_bytes());
        let map = Self {
            definition,
            version: format!("{:x}", hash.finalize()),
            svg,
        };
        map.validate()?;
        Ok(map)
    }
    pub fn feature(&self, id: &str) -> Option<&Feature> {
        self.definition.features.iter().find(|f| f.id == id)
    }
    fn validate(&self) -> Result<(), String> {
        let fail = || format!("Ungültiges Kartenpaket: {}", self.definition.id);
        if self.definition.id.is_empty()
            || self.definition.title.trim().is_empty()
            || self.definition.features.is_empty()
        {
            return Err(fail());
        }
        let mut ids = HashSet::new();
        for f in &self.definition.features {
            if f.id.is_empty()
                || f.label.trim().is_empty()
                || !ids.insert(f.id.as_str())
                || f.anchor.is_some_and(|a| a.iter().any(|v| !v.is_finite()))
            {
                return Err(fail());
            }
        }
        for b in self.definition.viewports.values() {
            if ![b.x, b.y, b.width, b.height].iter().all(|v| v.is_finite())
                || b.width <= 0.0
                || b.height <= 0.0
            {
                return Err(fail());
            }
        }
        let doc = roxmltree::Document::parse(self.svg).map_err(|_| fail())?;
        let root = doc.root_element();
        if root.tag_name().name() != "svg"
            || root.tag_name().namespace() != Some("http://www.w3.org/2000/svg")
        {
            return Err(fail());
        }
        let viewbox: Vec<f64> = root
            .attribute("viewBox")
            .unwrap_or_default()
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|s| !s.is_empty())
            .map(str::parse)
            .collect::<Result<_, _>>()
            .map_err(|_| fail())?;
        if viewbox.len() != 4
            || viewbox.iter().any(|n| !n.is_finite())
            || viewbox[2] <= 0.0
            || viewbox[3] <= 0.0
        {
            return Err(fail());
        }
        let mut rendered = HashSet::new();
        for node in root.descendants().filter(|n| n.is_element()) {
            // Packages are trusted, but keep active content out of the renderer.
            if ["script", "foreignObject"].contains(&node.tag_name().name())
                || node.attributes().any(|a| {
                    a.name().starts_with("on")
                        || (["href", "src"].contains(&a.name()) && !a.value().starts_with('#'))
                })
            {
                return Err(fail());
            }
            if let Some(id) = node.attribute("data-feature-id") {
                if !ids.contains(id) {
                    return Err(fail());
                }
                rendered.insert(id);
            }
        }
        if ids != rendered {
            return Err(fail());
        }
        Ok(())
    }
}
static MAPS: LazyLock<Vec<Map>> = LazyLock::new(|| {
    vec![
        Map::new(
            include_str!("../data/maps/world.json"),
            include_str!("../data/maps/world.svg"),
        )
        .expect("valid bundled world map"),
        Map::new(
            include_str!("../data/maps/world-river.json"),
            include_str!("../data/maps/world-river.svg"),
        )
        .expect("valid feature map"),
        Map::new(
            include_str!("../data/maps/world-marine.json"),
            include_str!("../data/maps/world-marine.svg"),
        )
        .expect("valid feature map"),
        Map::new(
            include_str!("../data/maps/world-lake.json"),
            include_str!("../data/maps/world-lake.svg"),
        )
        .expect("valid feature map"),
    ]
});
pub fn all() -> &'static [Map] {
    &MAPS
}
pub fn current(id: &str) -> Result<&'static Map, String> {
    all()
        .iter()
        .find(|m| m.definition.id == id)
        .ok_or_else(|| "Unbekannte Karte.".into())
}
pub fn version(id: &str, version: &str) -> Result<&'static Map, String> {
    all()
        .iter()
        .find(|m| m.definition.id == id && m.version == version)
        .ok_or_else(|| {
            "Diese Kartenversion ist nicht verfügbar. Bitte eine neue Runde starten.".into()
        })
}
pub fn validate_registry() -> Result<(), String> {
    for map in all() {
        map.validate()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const META: &str = r#"{"id":"fixture","title":"Regionen und Städte","features":[{"id":"region","label":"Region"},{"id":"city","label":"Stadt","anchor":[50,50]}],"viewports":{"detail":{"x":0,"y":0,"width":60,"height":60}}}"#;
    const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path data-feature-id="region" d="M0 0h40v40z"/><path data-feature-id="region" d="M0 50h20v20z"/><g class="marker" data-feature-id="city"><circle class="marker-hit" cx="50" cy="50" r="12"/><circle class="marker-dot" cx="50" cy="50" r="3"/></g></svg>"#;
    #[test]
    fn packages_support_shapes_markers_and_repeated_features() {
        let map = Map::new(META, SVG).unwrap();
        assert_eq!(map.feature("city").unwrap().anchor, Some([50.0, 50.0]));
        assert_eq!(map.version, Map::new(META, SVG).unwrap().version);
        assert_ne!(
            map.version,
            Map::new(&META.replace("Stadt", "Andere Stadt"), SVG)
                .unwrap()
                .version
        );
        let changed_svg: &'static str = Box::leak(SVG.replace("h40", "h41").into_boxed_str());
        assert_ne!(map.version, Map::new(META, changed_svg).unwrap().version);
    }
    #[test]
    fn rejects_invalid_packages() {
        for svg in [
            "<svg>",
            "<html/>",
            "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        ] {
            assert!(Map::new(META, svg).is_err());
        }
        assert!(Map::new(&META.replace("\"region\"", "\"missing\""), SVG).is_err());
        assert!(Map::new(&META.replace("\"width\":60", "\"width\":0"), SVG).is_err());
        assert!(Map::new(&META.replace("\"id\":\"city\"", "\"id\":\"region\""), SVG).is_err());
        validate_registry().unwrap();
        assert!(version("world", "missing").is_err());
    }
}
