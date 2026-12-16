use crate::{
    AppState,
    review::{self, Review},
    tasks::{self, AnswerStyle, CollectionDocument, Feedback, Question, Task},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::{HashMap, HashSet};
use subtle::ConstantTimeEq;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Debug)]
pub struct ApiError(StatusCode, String);
type Result<T> = std::result::Result<T, ApiError>;
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}
impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        tracing::error!(error = %e, "database operation failed");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Speichern oder Laden fehlgeschlagen. Bitte erneut versuchen.".into(),
        )
    }
}
impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> Self {
        tracing::error!(error = %e, "invalid stored data");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Gespeicherte Daten konnten nicht gelesen werden.".into(),
        )
    }
}
fn bad(s: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, s.into())
}
fn missing() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "Nicht gefunden.".into())
}
fn conflict(s: &str) -> ApiError {
    ApiError(StatusCode::CONFLICT, s.into())
}

pub fn router(state: AppState, origins: Vec<HeaderValue>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(origins)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    Router::new()
        .route(
            "/api/health",
            get(|| async { Json(json!({"status": "ok"})) }),
        )
        .nest(
            "/api/v1",
            Router::new()
                .route(
                    "/packages/{action}",
                    post(package_upload)
                        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
                        .delete(package_delete),
                )
                .route("/packages/{id}/{version}", get(package_document))
                .route("/packages/{id}/{version}/media/{name}", get(package_media))
                .route("/packages/{id}/{version}/export", get(package_export))
                .route("/packages/{id}/restore", post(package_restore))
                .route("/maps", get(maps_catalog))
                .route("/learning/layers", get(learning_layers))
                .route("/geography/{id}/{version}", get(geographic_snapshot))
                .route("/collections/archived", get(archived_collections))
                .route("/collections/{id}/baseline", get(geographic_baseline))
                .route("/collections/{id}/restore", post(restore_geographic))
                .route("/collections/{id}/unarchive", post(unarchive_geographic))
                .route("/maps/{id}/{version}", get(map_definition))
                .route("/maps/{id}/{version}/svg", get(map_svg))
                .route("/collections", get(collections).post(create_collection))
                .route("/collections/import", post(create_collection))
                .route(
                    "/collections/{id}",
                    get(collection)
                        .put(update_collection)
                        .delete(delete_collection),
                )
                .route("/collections/{id}/export", get(export_collection))
                .route("/collections/{id}/cover", axum::routing::put(update_cover))
                .route("/sessions", post(create_session))
                .route("/sessions/active", get(active_session))
                .route("/sessions/{id}", get(get_session).delete(abandon_session))
                .route("/sessions/{id}/retry", post(retry_session))
                .route("/sessions/{id}/answers", post(answer))
                .route("/sessions/{id}/next", post(next_question))
                .route("/progress", get(progress))
                .layer(middleware::from_fn_with_state(state.clone(), authenticate)),
        )
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
async fn maps_catalog() -> Json<Value> {
    let mut ids = HashSet::new();
    Json(json!(crate::maps::all().iter().filter(|m| ids.insert(m.definition.id.as_str())).map(|m| json!({"id": m.definition.id, "title": m.definition.title, "version": m.version})).collect::<Vec<_>>()))
}
async fn map_definition(Path((id, version)): Path<(String, String)>) -> Result<Response> {
    let map = crate::maps::version(&id, &version).map_err(|_| missing())?;
    Ok((
        [
            (header::VARY, "Authorization"),
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable",
            ),
        ],
        Json(json!(map)),
    )
        .into_response())
}
async fn map_svg(Path((id, version)): Path<(String, String)>) -> Result<Response> {
    let map = crate::maps::version(&id, &version).map_err(|_| missing())?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/svg+xml"),
            (header::VARY, "Authorization"),
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable",
            ),
        ],
        map.svg,
    )
        .into_response())
}
async fn authenticate(State(state): State<AppState>, request: Request, next: Next) -> Response {
    if let Some(expected) = &state.token {
        let actual = request
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer "))
            .unwrap_or_default();
        if !bool::from(actual.as_bytes().ct_eq(expected.as_bytes())) {
            return ApiError(
                StatusCode::UNAUTHORIZED,
                "API-Token fehlt oder ist ungültig. Bitte Verbindungseinstellungen prüfen.".into(),
            )
            .into_response();
        }
    }
    next.run(request).await
}
fn task_row(row: &sqlx::sqlite::SqliteRow) -> Result<Task> {
    Ok(Task {
        id: row.get("id"),
        collection_id: row.get("collection_id"),
        local_id: row.get("local_id"),
        kind: row.get("kind"),
        version: row.get("version"),
        payload: serde_json::from_str(row.get("payload"))?,
    })
}
async fn all_tasks(state: &AppState) -> Result<Vec<Task>> {
    sqlx::query("SELECT * FROM tasks WHERE active = 1 ORDER BY rowid")
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(task_row)
        .collect()
}
pub async fn seed(state: &AppState) -> anyhow::Result<()> {
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "INSERT OR IGNORE INTO collections(id,title,builtin) VALUES('countries','Länder finden',1)",
    )
    .execute(&mut *tx)
    .await?;
    let countries: Vec<Value> = serde_json::from_str(include_str!("../data/countries.json"))?;
    for mut country in countries {
        let code = country["code"].as_str().unwrap().to_owned();
        country["wikipedia_url"] = country["wikipediaUrl"].clone();
        sqlx::query("INSERT OR IGNORE INTO tasks(id,collection_id,local_id,kind,payload) VALUES(?,'countries',?,'country',?)")
            .bind(format!("country:{code}")).bind(code).bind(serde_json::to_string(&country)?).execute(&mut *tx).await?;
    }
    for task in crate::world::seed_tasks()? {
        sqlx::query("INSERT OR IGNORE INTO tasks(id,collection_id,local_id,kind,payload) VALUES(?,'countries',?,?,?)")
            .bind(task.id).bind(task.local_id).bind(task.kind).bind(serde_json::to_string(&task.payload)?).execute(&mut *tx).await?;
    }
    crate::geography::migrate(&mut tx).await?;
    crate::packages::seed(&mut tx).await?;
    tx.commit().await?;
    Ok(())
}
async fn learning_layers(State(state): State<AppState>) -> Result<Json<Value>> {
    let pool = all_tasks(&state).await?;
    let countries = pool
        .iter()
        .filter(|t| t.kind == "country")
        .map(crate::world::learning_feature)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(bad)?;
    let mut layers = vec![
        json!({"id":"world:country","title":"Länder","builtin":true,"kind":"country","selection":"shape","color":"#849d6b","features":countries,"map":tasks::MapReference::current("world",None).map_err(bad)?}),
    ];
    for row in sqlx::query("SELECT id,title,builtin,bundled_origin,geo_settings FROM collections WHERE deleted=0 AND geo_settings IS NOT NULL ORDER BY title COLLATE NOCASE").fetch_all(&state.db).await? {
        let id:String=row.get("id");let config:Value=serde_json::from_str(row.get("geo_settings"))?;
        let peers=pool.iter().filter(|t|t.collection_id==id).collect::<Vec<_>>();
        let version=peers.first().and_then(|t|t.payload["geo_version"].as_str()).map(String::from).unwrap_or_else(||{
            let items=peers.iter().map(|t|t.payload["feature"].clone()).collect::<Vec<_>>();crate::geography::hash(&crate::geography::dataset(&items,&config))
        });
        let features=peers.iter().map(|t|json!({"id":t.local_id,"label":t.payload["name"],"description":t.payload["description"],"wikipedia_url":t.payload["wikipedia_url"]})).collect::<Vec<_>>();
        let origin:Option<String>=row.get("bundled_origin");
        layers.push(json!({"id":origin.map(|o|format!("world:{o}")).unwrap_or_else(||format!("collection:{id}")),"title":row.get::<String,_>("title"),"builtin":row.get::<bool,_>("builtin"),"kind":"geographic","selection":"geometry","features":features,"geography":config,"color":config["style"]["color"],"geo":{"id":id,"version":version}}));
    }
    Ok(Json(json!(layers)))
}
async fn geographic_snapshot(
    State(state): State<AppState>,
    Path((id, version)): Path<(String, String)>,
) -> Result<Response> {
    let doc: Option<String> = sqlx::query_scalar(
        "SELECT document FROM geographic_snapshots WHERE collection_id=? AND version=?",
    )
    .bind(id)
    .bind(version)
    .fetch_optional(&state.db)
    .await?;
    let mut response = doc.ok_or_else(missing)?.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    Ok(response)
}
async fn archived_collections(State(state): State<AppState>) -> Result<Json<Value>> {
    let rows=sqlx::query("SELECT id,title,builtin,bundled_origin FROM collections WHERE deleted=1 AND geo_settings IS NOT NULL ORDER BY title COLLATE NOCASE").fetch_all(&state.db).await?;
    Ok(Json(json!(rows.iter().map(|r|json!({"id":r.get::<String,_>("id"),"title":r.get::<String,_>("title"),"builtin":r.get::<bool,_>("builtin"),"origin":r.get::<Option<String>,_>("bundled_origin")})).collect::<Vec<_>>())))
}
async fn geographic_baseline(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    let origin: Option<String> =
        sqlx::query_scalar("SELECT bundled_origin FROM collections WHERE id=?")
            .bind(&id)
            .fetch_optional(&state.db)
            .await?
            .flatten();
    let document = crate::geography::baseline(&origin.ok_or_else(missing)?).ok_or_else(missing)?;
    let current =
        sqlx::query("SELECT local_id,feature FROM geographic_features WHERE collection_id=?")
            .bind(id)
            .fetch_all(&state.db)
            .await?;
    let mut old = HashMap::new();
    for row in current {
        old.insert(
            row.get::<String, _>("local_id"),
            serde_json::from_str::<Value>(row.get("feature"))?,
        );
    }
    let baseline = document["items"].as_array().unwrap();
    let ids = baseline
        .iter()
        .map(|f| f["id"].as_str().unwrap())
        .collect::<HashSet<_>>();
    let added = baseline
        .iter()
        .filter(|f| !old.contains_key(f["id"].as_str().unwrap()))
        .count();
    let changed = baseline
        .iter()
        .filter(|f| old.get(f["id"].as_str().unwrap()).is_some_and(|v| v != *f))
        .count();
    let removed = old.keys().filter(|id| !ids.contains(id.as_str())).count();
    Ok(Json(
        json!({"version":crate::geography::hash(&document),"document":document,"changes":{"added":added,"changed":changed,"removed":removed}}),
    ))
}
async fn restore_geographic(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    let _guard = state.writes.lock().await;
    let origin: Option<String> =
        sqlx::query_scalar("SELECT bundled_origin FROM collections WHERE id=?")
            .bind(&id)
            .fetch_optional(&state.db)
            .await?
            .flatten();
    let origin = origin.ok_or_else(|| bad("Für diese Liste gibt es kein gebündeltes Original."))?;
    let document = crate::geography::normalize_document(
        crate::geography::baseline(&origin).ok_or_else(missing)?,
    )
    .map_err(bad)?;
    let mut tx = state.db.begin().await?;
    crate::geography::save(&mut tx, &id, &document, Some(&origin), false).await?;
    tx.commit().await?;
    Ok(Json(collection_value(&state, &id).await?))
}
async fn unarchive_geographic(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    let _guard = state.writes.lock().await;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM collections WHERE id=? AND geo_settings IS NOT NULL)",
    )
    .bind(&id)
    .fetch_one(&state.db)
    .await?;
    if !exists {
        return Err(missing());
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE collections SET deleted=0 WHERE id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE tasks SET active=1 WHERE id IN (SELECT task_id FROM geographic_features WHERE collection_id=?)").bind(&id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(collection_value(&state, &id).await?))
}
async fn collection_value(state: &AppState, id: &str) -> Result<Value> {
    let row = sqlx::query("SELECT * FROM collections WHERE id = ? AND deleted=0")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(missing)?;

    if id.starts_with("pack-") {
        let data: String = sqlx::query_scalar("SELECT catalog FROM packages WHERE id=?")
            .bind(id)
            .fetch_one(&state.db)
            .await?;
        return Ok(serde_json::from_str(&data)?);
    }
    let builtin = row.get::<bool, _>("builtin");
    let geography: Option<String> = row.get("geo_settings");
    if let Some(settings) = geography {
        let settings: Value = serde_json::from_str(&settings)?;
        let rows = sqlx::query(
            "SELECT feature FROM geographic_features WHERE collection_id=? ORDER BY rowid",
        )
        .bind(id)
        .fetch_all(&state.db)
        .await?;
        let items = rows
            .iter()
            .map(|r| serde_json::from_str::<Value>(r.get("feature")))
            .collect::<std::result::Result<Vec<_>, _>>()?;
        return Ok(
            json!({"id":id,"title":row.get::<String,_>("title"),"builtin":builtin,"editable":true,"origin":row.get::<Option<String>,_>("bundled_origin"),"task_type":"geographic","schema_version":2,"geography":settings,"items":items,"cover_image":row.get::<Option<String>,_>("cover_image"),"answer_style":"multiple_choice","quiz_ready":!items.is_empty()}),
        );
    }
    let tasks =
        sqlx::query("SELECT * FROM tasks WHERE collection_id=? AND active=1 ORDER BY rowid")
            .bind(id)
            .fetch_all(&state.db)
            .await?
            .iter()
            .map(task_row)
            .collect::<Result<Vec<_>>>()?;
    let kind = tasks
        .first()
        .map(|t| t.kind.as_str())
        .unwrap_or("multiple_choice");
    let distinct = tasks
        .iter()
        .map(|t| tasks::normalized(t.payload["answer"].as_str().unwrap_or_default()))
        .collect::<HashSet<_>>()
        .len();
    let mut quiz_topics = crate::world::catalog()
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| {
            ["country", "capital", "flag", "population"].contains(&t["id"].as_str().unwrap_or(""))
        })
        .cloned()
        .collect::<Vec<_>>();
    if id == "countries" {
        for r in sqlx::query("SELECT title,bundled_origin,geo_settings FROM collections WHERE deleted=0 AND bundled_origin IS NOT NULL ORDER BY rowid").fetch_all(&state.db).await? {
            let config:Value=serde_json::from_str(r.get("geo_settings"))?;
            quiz_topics.push(json!({"id":r.get::<String,_>("bundled_origin"),"label":r.get::<String,_>("title"),"worldwide":config["worldwide"]}));
        }
        quiz_topics.push(json!({"id":"mixed","label":"Gemischtes Quiz","worldwide":false}));
    }
    Ok(
        json!({"id": id, "title": row.get::<String,_>("title"), "builtin": builtin, "editable": !builtin, "cover_image": row.get::<Option<String>,_>("cover_image"), "task_type": kind, "items": tasks.iter().filter(|t| !builtin || t.kind == "country").map(|t| t.payload.clone()).collect::<Vec<_>>(), "quiz_topics": if builtin { json!(quiz_topics) } else { json!([]) }, "answer_style": row.get::<String,_>("answer_style"), "quiz_ready": !tasks.is_empty() && (kind != "multiple_choice" || row.get::<String,_>("answer_style") == "typed" || distinct >= 2), "map": if builtin { Some(tasks::MapReference::current("world", None).map_err(bad)?) } else { None }, "map_viewports": if builtin { crate::maps::current("world").map_err(bad)?.definition.viewports.keys().cloned().collect::<Vec<_>>() } else { vec![] } }),
    )
}
async fn collections(State(state): State<AppState>) -> Result<Json<Value>> {
    Ok(Json(Value::Array(collection_catalog(&state).await?)))
}
async fn collection_catalog(state: &AppState) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT id FROM collections WHERE deleted=0 ORDER BY (id='countries') DESC, builtin DESC, title COLLATE NOCASE",
    )
    .fetch_all(&state.db)
    .await?;
    let mut result = Vec::new();
    for row in rows {
        result.push(collection_value(state, row.get("id")).await?);
    }
    Ok(result)
}
async fn collection(State(state): State<AppState>, Path(id): Path<String>) -> Result<Json<Value>> {
    Ok(Json(collection_value(&state, &id).await?))
}
async fn create_collection(
    State(state): State<AppState>,
    Json(raw): Json<Value>,
) -> Result<(StatusCode, Json<Value>)> {
    if raw["task_type"] == "geographic"
        || raw["task_type"] == "point_location"
        || raw["type"] == "FeatureCollection"
    {
        let document = crate::geography::normalize_document(raw).map_err(bad)?;
        let _guard = state.writes.lock().await;
        let id = uuid::Uuid::new_v4().to_string();
        let mut tx = state.db.begin().await?;
        sqlx::query("INSERT INTO collections(id,title) VALUES(?,?)")
            .bind(&id)
            .bind(document["title"].as_str())
            .execute(&mut *tx)
            .await?;
        crate::geography::save(&mut tx, &id, &document, None, false).await?;
        tx.commit().await?;
        return Ok((
            StatusCode::CREATED,
            Json(collection_value(&state, &id).await?),
        ));
    }
    let mut input: CollectionDocument =
        serde_json::from_value(raw).map_err(|e| bad(e.to_string()))?;
    input.validate().map_err(bad)?;
    clean(&mut input);
    let _guard = state.writes.lock().await;
    let id = uuid::Uuid::new_v4().to_string();
    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO collections(id,title,cover_image,answer_style) VALUES(?,?,?,?)")
        .bind(&id)
        .bind(&input.title)
        .bind(&input.cover_image)
        .bind(input.answer_style.as_str())
        .execute(&mut *tx)
        .await?;
    for item in &input.items {
        sqlx::query("INSERT INTO tasks(id,collection_id,local_id,kind,payload) VALUES(?,?,?,?,?)")
            .bind(format!("{id}:{}", item["id"].as_str().unwrap()))
            .bind(&id)
            .bind(item["id"].as_str().unwrap())
            .bind(&input.task_type)
            .bind(serde_json::to_string(item)?)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(collection_value(&state, &id).await?),
    ))
}
fn clean(input: &mut CollectionDocument) {
    input.title = input.title.trim().into();
    for item in &mut input.items {
        for key in ["question", "answer", "name", "description"] {
            if let Some(value) = item[key].as_str() {
                item[key] = json!(value.trim());
            }
        }
    }
}
async fn invalidate_sessions(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    collection_id: &str,
) -> Result<()> {
    let session_task_ids: HashSet<String> =
        sqlx::query_scalar("SELECT id FROM tasks WHERE collection_id=?")
            .bind(collection_id)
            .fetch_all(&mut **tx)
            .await?
            .into_iter()
            .collect();
    let rows = sqlx::query("SELECT id,state FROM sessions WHERE completed = 0")
        .fetch_all(&mut **tx)
        .await?;
    for row in rows {
        let session: Session = serde_json::from_str(row.get("state"))?;
        if session
            .questions
            .iter()
            .any(|q| q.task.collection_id == collection_id || session_task_ids.contains(&q.task.id))
        {
            sqlx::query("UPDATE sessions SET completed = 1 WHERE id = ?")
                .bind(row.get::<String, _>("id"))
                .execute(&mut **tx)
                .await?;
        }
    }
    Ok(())
}
async fn update_collection(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(raw): Json<Value>,
) -> Result<Json<Value>> {
    if raw["task_type"] == "geographic"
        || raw["task_type"] == "point_location"
        || raw["type"] == "FeatureCollection"
    {
        let document = crate::geography::normalize_document(raw).map_err(bad)?;
        let _guard = state.writes.lock().await;
        let current = collection_value(&state, &id).await?;
        if current["task_type"] != "geographic" {
            return Err(bad(
                "Die Aufgabenart einer Sammlung kann nicht geändert werden.",
            ));
        }
        let mut tx = state.db.begin().await?;
        crate::geography::save(&mut tx, &id, &document, current["origin"].as_str(), false).await?;
        tx.commit().await?;
        return Ok(Json(collection_value(&state, &id).await?));
    }
    let mut input: CollectionDocument =
        serde_json::from_value(raw).map_err(|e| bad(e.to_string()))?;
    input.validate().map_err(bad)?;
    clean(&mut input);
    let _guard = state.writes.lock().await;
    let current = collection_value(&state, &id).await?;
    if current["editable"] == false {
        return Err(bad(
            "Die eingebaute Länder-Sammlung kann nicht bearbeitet werden.",
        ));
    }
    if current["task_type"] != input.task_type {
        return Err(bad(
            "Die Aufgabenart einer Sammlung kann nicht geändert werden.",
        ));
    }
    let existing = all_tasks(&state)
        .await?
        .into_iter()
        .filter(|t| t.collection_id == id)
        .map(|t| (t.local_id.clone(), t))
        .collect::<HashMap<_, _>>();
    // Saving only a cover through the full editor also leaves sessions intact.
    if current["title"].as_str() == Some(input.title.as_str())
        && existing.len() == input.items.len()
        && input.items.iter().all(|item| {
            existing
                .get(item["id"].as_str().unwrap())
                .is_some_and(|task| task.payload == *item)
        })
    {
        sqlx::query("UPDATE collections SET cover_image=?, answer_style=? WHERE id=?")
            .bind(&input.cover_image)
            .bind(input.answer_style.as_str())
            .bind(&id)
            .execute(&state.db)
            .await?;
        return Ok(Json(collection_value(&state, &id).await?));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE collections SET title = ?, cover_image = ?, answer_style = ? WHERE id = ?")
        .bind(&input.title)
        .bind(&input.cover_image)
        .bind(input.answer_style.as_str())
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE tasks SET active = 0 WHERE collection_id = ?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    for item in &input.items {
        let task_id = format!("{id}:{}", item["id"].as_str().unwrap());
        let changed = existing.get(item["id"].as_str().unwrap()).is_none_or(|t| {
            [
                "question",
                "answer",
                "map_id",
                "answer_feature_id",
                "viewport_id",
                "name",
                "latitude",
                "longitude",
            ]
            .iter()
            .any(|key| t.payload[key] != item[key])
        });
        sqlx::query("INSERT INTO tasks(id,collection_id,local_id,kind,payload) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, active=1, version=tasks.version+?")
            .bind(&task_id).bind(&id).bind(item["id"].as_str().unwrap()).bind(&input.task_type).bind(serde_json::to_string(item)?).bind(i64::from(changed)).execute(&mut *tx).await?;
        if changed {
            sqlx::query("DELETE FROM reviews WHERE task_id = ?")
                .bind(&task_id)
                .execute(&mut *tx)
                .await?;
        }
    }
    sqlx::query("DELETE FROM reviews WHERE task_id IN (SELECT id FROM tasks WHERE collection_id=? AND active=0)").bind(&id).execute(&mut *tx).await?;
    // Existing option sets must not survive edits to the source collection.
    invalidate_sessions(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(collection_value(&state, &id).await?))
}
async fn delete_collection(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let _guard = state.writes.lock().await;
    if collection_value(&state, &id).await?["editable"] == false {
        return Err(bad("Die Länder-Sammlung kann nicht gelöscht werden."));
    }
    let current = collection_value(&state, &id).await?;
    let mut tx = state.db.begin().await?;
    if current["task_type"] == "geographic" {
        sqlx::query("UPDATE collections SET deleted=1 WHERE id=?")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE tasks SET active=0 WHERE collection_id=?")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
        invalidate_sessions(&mut tx, &id).await?;
        tx.commit().await?;
        return Ok(StatusCode::NO_CONTENT);
    }
    sqlx::query("UPDATE tasks SET active=0 WHERE collection_id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "DELETE FROM reviews WHERE task_id IN (SELECT id FROM tasks WHERE collection_id=?)",
    )
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    // Keep the collection and task identifiers for historical attempts, but remove it from navigation.
    sqlx::query("UPDATE collections SET deleted=1 WHERE id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    invalidate_sessions(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
// A required JSON value distinguishes explicit removal from a missing field.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CoverUpdate {
    cover_image: Value,
}
async fn update_cover(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<CoverUpdate>,
) -> Result<Json<Value>> {
    let cover = match &input.cover_image {
        Value::Null => None,
        Value::String(value) => Some(value.as_str()),
        _ => return Err(bad("Titelbild muss eine URL oder null sein.")),
    };
    crate::covers::validate(cover).map_err(bad)?;
    let _guard = state.writes.lock().await;
    if collection_value(&state, &id).await?["editable"] == false {
        return Err(bad(
            "Die eingebaute Länder-Sammlung kann nicht bearbeitet werden.",
        ));
    }
    sqlx::query("UPDATE collections SET cover_image=? WHERE id=? AND deleted=0")
        .bind(cover)
        .bind(&id)
        .execute(&state.db)
        .await?;
    Ok(Json(collection_value(&state, &id).await?))
}

async fn export_collection(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    let c = collection_value(&state, &id).await?;
    if c["task_type"] == "geographic" {
        return Ok(Json(
            json!({"schema_version":2,"task_type":"geographic","title":c["title"],"geography":c["geography"],"cover_image":c["cover_image"],"items":c["items"]}),
        ));
    }
    if c["builtin"] == true || c["task_type"] == "package" {
        return Err(bad(
            "Der JSON-Export ist für eigene Fragenlisten vorgesehen.",
        ));
    }
    let mut document = json!({"schema_version": 1, "task_type": c["task_type"], "title": c["title"], "items": c["items"]});
    if c["task_type"] == "multiple_choice" {
        document["answer_style"] = c["answer_style"].clone();
    }
    if !c["cover_image"].is_null() {
        document["cover_image"] = c["cover_image"].clone();
    }
    Ok(Json(document))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Session {
    id: String,
    mode: String,
    region: String,
    #[serde(default)]
    topic: Option<String>,
    #[serde(default)]
    collection_id: Option<String>,
    #[serde(default)]
    all_collections: bool,
    #[serde(default)]
    question_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    retry_of: Option<String>,
    cursor: usize,
    completed: bool,
    questions: Vec<Question>,
}
impl Session {
    fn public(&self) -> Value {
        json!({"id": self.id, "all_collections": self.all_collections, "question_count": self.question_count, "retry_of": self.retry_of, "mode": self.mode, "region": self.region, "topic": self.topic, "collection_id": self.collection_id, "cursor": self.cursor, "completed": self.completed, "questions": self.questions.iter().map(Question::public).collect::<Vec<_>>()})
    }
}
#[derive(Deserialize)]
struct Start {
    #[serde(default)]
    all_collections: bool,
    question_count: Option<usize>,
    mode: String,
    collection_id: Option<String>,
    region: Option<String>,
    topic: Option<String>,
}
async fn load_session(state: &AppState, id: &str) -> Result<Session> {
    let (mut session, closed) = load_session_record(state, id).await?;
    session.completed = closed;
    Ok(session)
}
async fn load_session_record(state: &AppState, id: &str) -> Result<(Session, bool)> {
    let row = sqlx::query("SELECT state,completed FROM sessions WHERE id=?")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(missing)?;
    Ok((
        serde_json::from_str(row.get("state"))?,
        row.get("completed"),
    ))
}
async fn insert_session(
    db: &mut sqlx::SqliteConnection,
    session: &Session,
    now: i64,
) -> Result<()> {
    sqlx::query("INSERT INTO sessions(id,created_at,state) VALUES(?,?,?)")
        .bind(&session.id)
        .bind(now)
        .bind(serde_json::to_string(session)?)
        .execute(db)
        .await?;
    Ok(())
}
async fn save_session(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    session: &Session,
) -> Result<()> {
    sqlx::query("UPDATE sessions SET state=?, completed=? WHERE id=?")
        .bind(serde_json::to_string(session)?)
        .bind(session.completed)
        .bind(&session.id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
// Each pass gives every nonempty group one turn in random order.
fn draw_balanced<T>(mut groups: Vec<Vec<T>>, count: usize) -> Vec<T> {
    let mut selected = Vec::new();
    let mut rng = rand::rng();
    while !groups.is_empty() {
        groups.shuffle(&mut rng);
        for group in &mut groups {
            if let Some(item) = group.pop() {
                selected.push(item);
                if selected.len() == count {
                    return selected;
                }
            }
        }
        groups.retain(|group| !group.is_empty());
    }
    selected
}

fn mixed_tasks(pool: &[Task], styles: &HashMap<String, AnswerStyle>, count: usize) -> Vec<Task> {
    let mut groups = HashMap::<&str, HashMap<&str, Vec<&Task>>>::new();
    for task in pool
        .iter()
        .filter(|t| styles.contains_key(&t.collection_id))
    {
        let topic = task.payload["mode"]
            .as_str()
            .unwrap_or_else(|| crate::world::topic(task));
        groups
            .entry(&task.collection_id)
            .or_default()
            .entry(topic)
            .or_default()
            .push(task);
    }
    let mut rng = rand::rng();
    let collections: Vec<_> = groups
        .into_values()
        .map(|modes| {
            let mut modes: Vec<_> = modes.into_values().collect();
            for tasks in &mut modes {
                tasks.shuffle(&mut rng);
            }
            // Build each collection's draw order from its underlying modes.
            let mut queue = draw_balanced(modes, count);
            queue.reverse();
            queue
        })
        .collect();
    draw_balanced(collections, count)
        .into_iter()
        .cloned()
        .collect()
}

async fn create_session(
    State(state): State<AppState>,
    Json(start): Json<Start>,
) -> Result<Json<Value>> {
    if !["quiz", "review"].contains(&start.mode.as_str()) {
        return Err(bad("Unbekannter Modus."));
    }
    let _guard = state.writes.lock().await;
    let now = (state.clock)();
    let pool = all_tasks(&state).await?;
    let mut selected: Vec<Task>;
    let mut count = start.question_count.unwrap_or(10);
    if start.mode == "quiz" && (count == 0 || (!start.all_collections && count > 100)) {
        return Err(bad("Bitte 1 bis 100 Fragen wählen."));
    }
    let mut effective_region = start.region.clone().unwrap_or_else(|| "Welt".into());
    let mut styles = HashMap::<String, AnswerStyle>::new();
    if start.mode == "review" {
        let rows = sqlx::query("SELECT task_id,state,answer_style FROM reviews")
            .fetch_all(&state.db)
            .await?;
        let mut eligible = Vec::new();
        for row in rows {
            let review: Review = serde_json::from_str(row.get("state"))?;
            if let Some(priority) = review.priority(now)
                && let Some(task) = pool
                    .iter()
                    .find(|t| t.id == row.get::<String, _>("task_id"))
            {
                // A shortened collection may temporarily lack distractors.
                let style: AnswerStyle =
                    serde_json::from_value(json!(row.get::<String, _>("answer_style")))?;
                styles.insert(task.id.clone(), style);
                if tasks::generate(task, &pool, style).is_ok() {
                    eligible.push((priority, task.clone()));
                }
            }
        }
        eligible.shuffle(&mut rand::rng());
        eligible.sort_by_key(|(priority, _)| *priority);
        selected = eligible
            .into_iter()
            .take(10)
            .map(|(_, task)| task)
            .collect();
    } else if start.all_collections {
        effective_region = "Welt".into();
        let mut sources = HashMap::new();
        for c in collection_catalog(&state).await? {
            if c["quiz_ready"] == true {
                sources.insert(
                    serde_json::from_value(c["id"].clone())?,
                    serde_json::from_value(c["answer_style"].clone())?,
                );
            }
        }
        if count > 100.max(sources.len()) {
            return Err(bad("Zu viele Fragen für diese Runde."));
        }
        count = count.max(sources.len());
        selected = mixed_tasks(&pool, &sources, count);
        for task in &selected {
            styles.insert(task.id.clone(), sources[&task.collection_id]);
        }
    } else {
        let id = start
            .collection_id
            .clone()
            .ok_or_else(|| bad("Bitte eine Sammlung wählen."))?;
        let collection = collection_value(&state, &id).await?;
        let style: AnswerStyle = serde_json::from_value(collection["answer_style"].clone())?;
        if collection["geography"]["worldwide"] == true {
            effective_region = "Welt".into();
        }
        for task in pool.iter().filter(|t| t.collection_id == id) {
            styles.insert(task.id.clone(), style);
        }
        if collection["task_type"] == "package" {
            selected = crate::packages::select(&pool, &collection, start.topic.as_deref(), count)
                .map_err(bad)?;
            effective_region = "Welt".into();
        } else if id == "countries" {
            let topic = start.topic.as_deref().unwrap_or("country");
            if pool
                .iter()
                .any(|t| crate::world::topic(t) == topic && t.payload["worldwide"] == true)
            {
                effective_region = "Welt".into();
            }
            selected = crate::world::select(&pool, topic, &effective_region, count).map_err(bad)?;
        } else {
            selected = pool
                .iter()
                .filter(|t| {
                    t.collection_id == id
                        && (!["point_location", "geographic"].contains(&t.kind.as_str())
                            || effective_region == "Welt"
                            || t.payload["continent"] == effective_region)
                })
                .cloned()
                .collect();
            selected.shuffle(&mut rand::rng());
            selected.truncate(count);
        }
    }
    if selected.is_empty() {
        return Err(bad("Keine passenden Fragen verfügbar."));
    }
    selected.shuffle(&mut rand::rng());
    let questions = selected
        .iter()
        .map(|t| tasks::generate(t, &pool, styles.get(&t.id).copied().unwrap_or_default()))
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(bad)?;
    let session = Session {
        id: uuid::Uuid::new_v4().to_string(),
        mode: start.mode.clone(),
        region: effective_region,
        all_collections: start.mode == "quiz" && start.all_collections,
        question_count: (start.mode == "quiz").then_some(count),
        retry_of: None,
        topic: if start.all_collections {
            None
        } else {
            start.topic
        },
        collection_id: if start.mode == "review" || start.all_collections {
            None
        } else {
            start.collection_id
        },
        cursor: 0,
        completed: false,
        questions,
    };
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE sessions SET completed=1 WHERE completed=0")
        .execute(&mut *tx)
        .await?;
    insert_session(&mut tx, &session, now).await?;
    tx.commit().await?;
    Ok(Json(session.public()))
}
async fn retry_session(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>> {
    let _guard = state.writes.lock().await;
    let (source, closed) = load_session_record(&state, &id).await?;
    if source.mode != "quiz" {
        return Err(bad("Nur Quizrunden können hier wiederholt werden."));
    }
    // Abandoning or invalidating a session only sets the database column.
    if !closed || !source.completed {
        return Err(conflict(
            "Nur abgeschlossene Quizrunden können wiederholt werden.",
        ));
    }
    let missed: Vec<_> = source
        .questions
        .iter()
        .filter(|q| {
            q.response
                .as_ref()
                .is_some_and(|response| !response.correct)
        })
        .collect();
    if missed.is_empty() {
        return Err(bad("In dieser Runde gibt es keine Fehler zu wiederholen."));
    }
    if let Some(active) = load_active_session(&state).await? {
        if active.retry_of.as_deref() == Some(id.as_str()) {
            return Ok(Json(active.public()));
        }
        return Err(conflict("Es läuft bereits eine andere Runde."));
    }

    let pool = all_tasks(&state).await?;
    let mut questions = Vec::with_capacity(missed.len());
    for previous in missed {
        let task = pool
            .iter()
            .find(|t| t.id == previous.task.id && t.version == previous.task.version)
            .ok_or_else(|| {
                conflict("Eine Frage wurde geändert oder entfernt. Bitte eine neue Runde starten.")
            })?;
        questions.push(tasks::generate(task, &pool, previous.answer_style).map_err(bad)?);
    }
    questions.shuffle(&mut rand::rng());
    let session = Session {
        id: uuid::Uuid::new_v4().to_string(),
        retry_of: Some(id),
        cursor: 0,
        completed: false,
        questions,
        ..source
    };
    let mut db = state.db.acquire().await?;
    insert_session(&mut db, &session, (state.clock)()).await?;
    Ok(Json(session.public()))
}
async fn load_active_session(state: &AppState) -> Result<Option<Session>> {
    let raw: Option<String> = sqlx::query_scalar(
        "SELECT state FROM sessions WHERE completed=0 ORDER BY created_at DESC LIMIT 1",
    )
    .fetch_optional(&state.db)
    .await?;
    raw.map(|raw| serde_json::from_str(&raw))
        .transpose()
        .map_err(ApiError::from)
}
async fn active_session(State(state): State<AppState>) -> Result<Json<Value>> {
    Ok(Json(
        load_active_session(&state)
            .await?
            .map(|session| session.public())
            .unwrap_or(Value::Null),
    ))
}
async fn get_session(State(state): State<AppState>, Path(id): Path<String>) -> Result<Json<Value>> {
    Ok(Json(load_session(&state, &id).await?.public()))
}
async fn abandon_session(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let _guard = state.writes.lock().await;
    sqlx::query("UPDATE sessions SET completed=1 WHERE id=?")
        .bind(id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
struct Answer {
    question_id: String,
    selected: String,
}
async fn answer(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<Answer>,
) -> Result<Json<Value>> {
    let _guard = state.writes.lock().await;
    let mut session = load_session(&state, &id).await?;
    let index = session
        .questions
        .iter()
        .position(|q| q.id == input.question_id)
        .ok_or_else(missing)?;
    // Retried requests return the original result, even if the session moved on.
    if session.questions[index].response.is_some() {
        return Ok(Json(session.public()));
    }
    if session.completed || index != session.cursor {
        return Err(conflict(
            "Diese Frage ist nicht mehr aktiv. Bitte eine neue Runde starten.",
        ));
    }
    let q = &mut session.questions[index];
    let current = sqlx::query("SELECT version,active FROM tasks WHERE id=?")
        .bind(&q.task.id)
        .fetch_one(&state.db)
        .await?;
    if !current.get::<bool, _>("active") || current.get::<i64, _>("version") != q.task.version {
        return Err(conflict(
            "Der Inhalt wurde geändert. Bitte eine neue Runde starten.",
        ));
    }
    let correct = tasks::handler(&q.task.kind)
        .map_err(bad)?
        .check(q, &input.selected)
        .map_err(bad)?;
    let now = (state.clock)();
    let mut tx = state.db.begin().await?;
    sqlx::query("INSERT INTO attempts(session_id,question_id,task_id,task_version,snapshot,correct,practice,answered_at) VALUES(?,?,?,?,?,?,?,?)")
        .bind(&id).bind(&q.id).bind(&q.task.id).bind(q.task.version).bind(serde_json::to_string(&q.task.payload)?).bind(correct).bind(session.mode == "review" || session.retry_of.is_some()).bind(now).execute(&mut *tx).await?;
    let previous = sqlx::query("SELECT state FROM reviews WHERE task_id=?")
        .bind(&q.task.id)
        .fetch_optional(&mut *tx)
        .await?
        .map(|r| serde_json::from_str::<Review>(r.get("state")))
        .transpose()?;
    match review::advance(previous, correct, now) {
        Some(review) => {
            sqlx::query("INSERT INTO reviews(task_id,state,answer_style) VALUES(?,?,?) ON CONFLICT(task_id) DO UPDATE SET state=excluded.state").bind(&q.task.id).bind(serde_json::to_string(&review)?).bind(q.answer_style.as_str()).execute(&mut *tx).await?;
        }
        None => {
            sqlx::query("DELETE FROM reviews WHERE task_id=?")
                .bind(&q.task.id)
                .execute(&mut *tx)
                .await?;
        }
    }
    q.response = Some(Feedback {
        selected: input.selected,
        correct,
        expected: q.expected.clone(),
        answer_label: q.answer_label.clone(),
        wikipedia_url: q.wikipedia_url.clone(),
        description: q.task.payload["description"].as_str().map(String::from),
        details: crate::geography::details(&q.task.payload),
    });
    save_session(&mut tx, &session).await?;
    tx.commit().await?;
    Ok(Json(session.public()))
}
async fn next_question(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<NextQuestion>,
) -> Result<Json<Value>> {
    let _guard = state.writes.lock().await;
    let mut session = load_session(&state, &id).await?;
    if session.completed {
        return Ok(Json(session.public()));
    }
    let q = &session.questions[session.cursor];
    if q.id != input.question_id {
        return Ok(Json(session.public()));
    } // Idempotent next on retry.
    if q.response.is_none() {
        return Err(bad("Bitte zuerst antworten."));
    }
    if session.cursor + 1 == session.questions.len() {
        session.completed = true;
    } else {
        session.cursor += 1;
    }
    let mut tx = state.db.begin().await?;
    save_session(&mut tx, &session).await?;
    tx.commit().await?;
    Ok(Json(session.public()))
}
#[derive(Deserialize)]
struct NextQuestion {
    question_id: String,
}
async fn progress(State(state): State<AppState>) -> Result<Json<Value>> {
    let now = (state.clock)();
    let counts = sqlx::query("SELECT COUNT(*) AS attempts, COALESCE(SUM(correct),0) AS correct, COUNT(DISTINCT task_id) AS covered FROM attempts").fetch_one(&state.db).await?;
    let recent = sqlx::query("SELECT correct FROM attempts ORDER BY id DESC LIMIT 100")
        .fetch_all(&state.db)
        .await?;
    let tasks = all_tasks(&state).await?;
    let rows = sqlx::query("SELECT task_id,state,answer_style FROM reviews")
        .fetch_all(&state.db)
        .await?;
    let mut entries = Vec::new();
    let mut mistakes = 0;
    let mut due = 0;
    let mut scheduled = 0;
    let mut next_due: Option<i64> = None;
    for row in rows {
        let Some(task) = tasks
            .iter()
            .find(|t| t.id == row.get::<String, _>("task_id"))
        else {
            continue;
        };
        let review: Review = serde_json::from_str(row.get("state"))?;
        match &review {
            Review::Correction { .. } => mistakes += 1,
            Review::Review { due_at, .. } => {
                scheduled += 1;
                if *due_at <= now {
                    due += 1;
                } else {
                    next_due = Some(next_due.map_or(*due_at, |d| d.min(*due_at)));
                }
            }
        }
        entries.push(json!({"task_id": task.id, "task_type": task.kind, "label": task.payload["question"].as_str().or(task.payload["name"].as_str()), "state": review, "answer_style": row.get::<String,_>("answer_style")}));
    }
    let available_reviews = entries
        .iter()
        .filter(|e| {
            let review: Review =
                serde_json::from_value(e["state"].clone()).expect("serialized review");
            review.priority(now).is_some()
                && tasks
                    .iter()
                    .find(|t| t.id == e["task_id"])
                    .is_some_and(|t| {
                        tasks::generate(
                            t,
                            &tasks,
                            serde_json::from_value(e["answer_style"].clone()).unwrap_or_default(),
                        )
                        .is_ok()
                    })
        })
        .count();
    Ok(Json(
        json!({"attempts": counts.get::<i64,_>("attempts"), "correct": counts.get::<i64,_>("correct"), "covered": counts.get::<i64,_>("covered"), "available": tasks.len(), "recent_attempts": recent.len(), "recent_correct": recent.iter().filter(|r| r.get::<bool,_>("correct")).count(), "mistakes": mistakes, "due": due, "scheduled": scheduled, "available_reviews": available_reviews, "next_due_at": next_due, "reviews": entries, "server_time": now}),
    ))
}

async fn package_upload(
    State(state): State<AppState>,
    Path(action): Path<String>,
    bytes: axum::body::Bytes,
) -> Result<Json<Value>> {
    if !matches!(action.as_str(), "preview" | "import") {
        return Err(missing());
    }
    let id = format!("pack-{}", uuid::Uuid::new_v4());
    let (p, bytes) = tokio::task::spawn_blocking(move || {
        crate::packages::parse(&bytes, &id, false).map(|p| (p, bytes))
    })
    .await
    .map_err(|_| bad("Ungültiges Paket"))?
    .map_err(|e| bad(e.to_string()))?;
    if action == "import" {
        let _guard = state.writes.lock().await;
        let mut tx = state.db.begin().await?;
        crate::packages::install(&mut tx, &p, Some(&bytes)).await?;
        tx.commit().await?;
    }
    Ok(Json(p.catalog))
}
async fn package_delete(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let _guard = state.writes.lock().await;
    let mut tx = state.db.begin().await?;
    if sqlx::query("UPDATE collections SET deleted=1 WHERE id=? AND builtin=0 AND id IN (SELECT id FROM packages)").bind(&id).execute(&mut *tx).await?.rows_affected()==0{return Err(missing())}
    sqlx::query("UPDATE tasks SET active=0 WHERE collection_id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    invalidate_sessions(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn package_restore(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let _guard = state.writes.lock().await;
    let p = crate::packages::original(&id).ok_or_else(missing)?;
    let mut tx = state.db.begin().await?;
    crate::packages::install(&mut tx, p, None).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn package_document(
    State(state): State<AppState>,
    Path((id, v)): Path<(String, String)>,
) -> Result<Response> {
    let doc: String =
        sqlx::query_scalar("SELECT document FROM package_snapshots WHERE id=? AND version=?")
            .bind(id)
            .bind(v)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(missing)?;
    Ok(([(header::CONTENT_TYPE, "application/json")], doc).into_response())
}
async fn archive(state: &AppState, id: String, v: String) -> Result<axum::body::Bytes> {
    let data: Vec<u8> =
        sqlx::query_scalar("SELECT archive FROM package_snapshots WHERE id=? AND version=?")
            .bind(&id)
            .bind(v)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(missing)?;
    Ok(data.into())
}
async fn package_export(
    State(state): State<AppState>,
    Path((id, v)): Path<(String, String)>,
) -> Result<Response> {
    Ok((
        [(header::CONTENT_TYPE, "application/zip")],
        archive(&state, id, v).await?,
    )
        .into_response())
}
async fn package_media(
    State(state): State<AppState>,
    Path((id, v, name)): Path<(String, String, String)>,
) -> Result<Response> {
    use std::io::Read;
    let bytes = archive(&state, id, v).await?;
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| missing())?;
    let mut data = vec![];
    z.by_name(&name)
        .map_err(|_| missing())?
        .take(12 * 1024 * 1024)
        .read_to_end(&mut data)
        .map_err(|_| missing())?;
    let mime = match image::guess_format(&data) {
        Ok(image::ImageFormat::Png) => "image/png",
        Ok(image::ImageFormat::Jpeg) => "image/jpeg",
        Ok(image::ImageFormat::WebP) => "image/webp",
        _ => return Err(missing()),
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable",
            ),
        ],
        data,
    )
        .into_response())
}
