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
                .route("/maps", get(maps_catalog))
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
    tx.commit().await?;
    Ok(())
}
async fn collection_value(state: &AppState, id: &str) -> Result<Value> {
    let row = sqlx::query("SELECT * FROM collections WHERE id = ? AND deleted=0")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(missing)?;
    let tasks = all_tasks(state)
        .await?
        .into_iter()
        .filter(|t| t.collection_id == id)
        .collect::<Vec<_>>();
    let builtin = row.get::<bool, _>("builtin");
    let kind = tasks
        .first()
        .map(|t| t.kind.as_str())
        .unwrap_or("multiple_choice");
    let distinct = tasks
        .iter()
        .map(|t| tasks::normalized(t.payload["answer"].as_str().unwrap_or_default()))
        .collect::<HashSet<_>>()
        .len();
    Ok(
        json!({"id": id, "title": row.get::<String,_>("title"), "builtin": builtin, "cover_image": row.get::<Option<String>,_>("cover_image"), "task_type": kind, "items": tasks.iter().map(|t| t.payload.clone()).collect::<Vec<_>>(), "answer_style": row.get::<String,_>("answer_style"), "quiz_ready": !tasks.is_empty() && (kind != "multiple_choice" || row.get::<String,_>("answer_style") == "typed" || distinct >= 2), "map": if builtin { Some(tasks::MapReference::current("world", None).map_err(bad)?) } else { None }, "map_viewports": if builtin { crate::maps::current("world").map_err(bad)?.definition.viewports.keys().cloned().collect::<Vec<_>>() } else { vec![] } }),
    )
}
async fn collections(State(state): State<AppState>) -> Result<Json<Value>> {
    let rows = sqlx::query(
        "SELECT id FROM collections WHERE deleted=0 ORDER BY builtin DESC, title COLLATE NOCASE",
    )
    .fetch_all(&state.db)
    .await?;
    let mut result = Vec::new();
    for row in rows {
        result.push(collection_value(&state, row.get("id")).await?);
    }
    Ok(Json(json!(result)))
}
async fn collection(State(state): State<AppState>, Path(id): Path<String>) -> Result<Json<Value>> {
    Ok(Json(collection_value(&state, &id).await?))
}
async fn create_collection(
    State(state): State<AppState>,
    Json(mut input): Json<CollectionDocument>,
) -> Result<(StatusCode, Json<Value>)> {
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
        for key in ["question", "answer"] {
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
    let rows = sqlx::query("SELECT id,state FROM sessions WHERE completed = 0")
        .fetch_all(&mut **tx)
        .await?;
    for row in rows {
        let session: Session = serde_json::from_str(row.get("state"))?;
        if session
            .questions
            .iter()
            .any(|q| q.task.collection_id == collection_id)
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
    Json(mut input): Json<CollectionDocument>,
) -> Result<Json<Value>> {
    input.validate().map_err(bad)?;
    clean(&mut input);
    let _guard = state.writes.lock().await;
    let current = collection_value(&state, &id).await?;
    if current["builtin"] == true {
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
    if collection_value(&state, &id).await?["builtin"] == true {
        return Err(bad("Die Länder-Sammlung kann nicht gelöscht werden."));
    }
    let mut tx = state.db.begin().await?;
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
    if collection_value(&state, &id).await?["builtin"] == true {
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
    if c["builtin"] == true {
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
    cursor: usize,
    completed: bool,
    questions: Vec<Question>,
}
impl Session {
    fn public(&self) -> Value {
        json!({"id": self.id, "mode": self.mode, "region": self.region, "cursor": self.cursor, "completed": self.completed, "questions": self.questions.iter().map(Question::public).collect::<Vec<_>>()})
    }
}
#[derive(Deserialize)]
struct Start {
    mode: String,
    collection_id: Option<String>,
    region: Option<String>,
}
async fn load_session(state: &AppState, id: &str) -> Result<Session> {
    let row = sqlx::query("SELECT state,completed FROM sessions WHERE id=?")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(missing)?;
    let mut session: Session = serde_json::from_str(row.get("state"))?;
    session.completed = row.get("completed");
    Ok(session)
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
    } else {
        let id = start
            .collection_id
            .ok_or_else(|| bad("Bitte eine Sammlung wählen."))?;
        let collection = collection_value(&state, &id).await?;
        let style: AnswerStyle = serde_json::from_value(collection["answer_style"].clone())?;
        for task in pool.iter().filter(|t| t.collection_id == id) {
            styles.insert(task.id.clone(), style);
        }
        let region = start.region.as_deref().unwrap_or("Welt");
        selected = pool
            .iter()
            .filter(|t| {
                t.collection_id == id
                    && (t.kind != "country" || region == "Welt" || t.payload["continent"] == region)
            })
            .cloned()
            .collect();
        selected.shuffle(&mut rand::rng());
        selected.truncate(10);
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
        mode: start.mode,
        region: start.region.unwrap_or_else(|| "Welt".into()),
        cursor: 0,
        completed: false,
        questions,
    };
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE sessions SET completed=1 WHERE completed=0")
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO sessions(id,created_at,state) VALUES(?,?,?)")
        .bind(&session.id)
        .bind(now)
        .bind(serde_json::to_string(&session)?)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(session.public()))
}
async fn active_session(State(state): State<AppState>) -> Result<Json<Value>> {
    let row =
        sqlx::query("SELECT id FROM sessions WHERE completed=0 ORDER BY created_at DESC LIMIT 1")
            .fetch_optional(&state.db)
            .await?;
    match row {
        Some(row) => Ok(Json(load_session(&state, row.get("id")).await?.public())),
        None => Ok(Json(Value::Null)),
    }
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
        .bind(&id).bind(&q.id).bind(&q.task.id).bind(q.task.version).bind(serde_json::to_string(&q.task.payload)?).bind(correct).bind(session.mode == "review").bind(now).execute(&mut *tx).await?;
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
