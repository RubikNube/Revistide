use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use revistide_server::{AppState, api};
use serde_json::{Value, json};
use std::sync::{
    Arc,
    atomic::{AtomicI64, Ordering},
};
use tower::ServiceExt;

async fn setup() -> (AppState, Router) {
    let state = AppState::open("sqlite::memory:", Some("test-token".into()))
        .await
        .unwrap();
    let router = api::router(state.clone(), vec!["https://example.test".parse().unwrap()]);
    (state, router)
}
async fn request(
    app: &Router,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"))
        .header("Authorization", "Bearer test-token");
    if body.is_some() {
        builder = builder.header("Content-Type", "application/json");
    }
    let response = app
        .clone()
        .oneshot(
            builder
                .body(body.map_or(Body::empty(), |v| Body::from(v.to_string())))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}
fn content() -> Value {
    json!({"schema_version":1,"task_type":"multiple_choice","title":"Hauptstädte","items":[{"id":"fr","question":"Hauptstadt Frankreichs?","answer":"Paris","wikipedia_url":"https://de.wikipedia.org/wiki/Paris"},{"id":"de","question":"Hauptstadt Deutschlands?","answer":"Berlin"},{"id":"it","question":"Hauptstadt Italiens?","answer":"Rom"}]})
}
async fn create(app: &Router) -> String {
    let (status, value) = request(app, "POST", "/collections", Some(content())).await;
    assert_eq!(status, StatusCode::CREATED, "{value}");
    value["id"].as_str().unwrap().into()
}
async fn quiz(app: &Router, id: &str) -> Value {
    let (status, value) = request(
        app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":id})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    value
}
async fn expected(state: &AppState, id: &str, index: usize) -> String {
    let raw: String = sqlx::query_scalar("SELECT state FROM sessions WHERE id=?")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let value: Value = serde_json::from_str(&raw).unwrap();
    value["questions"][index]["expected"]
        .as_str()
        .unwrap()
        .into()
}
#[tokio::test]
async fn authentication_health_and_cors() {
    let (_, app) = setup().await;
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/progress")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/health")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    for (origin, allowed) in [("https://example.test", true), ("https://evil.test", false)] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("OPTIONS")
                    .uri("/api/v1/progress")
                    .header("Origin", origin)
                    .header("Access-Control-Request-Method", "GET")
                    .header("Access-Control-Request-Headers", "authorization")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            response
                .headers()
                .contains_key("access-control-allow-origin"),
            allowed
        );
    }
}
#[tokio::test]
async fn imports_are_atomic_and_export_round_trips() {
    let (state, app) = setup().await;
    let mut invalid = content();
    invalid["items"][2]["id"] = json!("fr");
    assert_eq!(
        request(&app, "POST", "/collections/import", Some(invalid))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM collections")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(count, 1);
    let id = create(&app).await;
    let (status, export) = request(&app, "GET", &format!("/collections/{id}/export"), None).await;
    assert_eq!(status, StatusCode::OK);
    let mut exported_content = content();
    exported_content["answer_style"] = json!("multiple_choice");
    assert_eq!(export, exported_content);
    assert_eq!(
        request(&app, "POST", "/collections/import", Some(export))
            .await
            .0,
        StatusCode::CREATED
    );
    let (_, collections) = request(&app, "GET", "/collections", None).await;
    assert_eq!(collections.as_array().unwrap().len(), 3);
}
#[tokio::test]
async fn answers_and_next_are_idempotent_and_recover_on_reload() {
    let (state, app) = setup().await;
    let id = create(&app).await;
    let session = quiz(&app, &id).await;
    let sid = session["id"].as_str().unwrap();
    assert!(session["questions"][0].get("expected").is_none());
    let good = expected(&state, sid, 0).await;
    let wrong = session["questions"][0]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] != good)
        .unwrap()["id"]
        .as_str()
        .unwrap();
    let body = json!({"question_id":session["questions"][0]["id"],"selected":wrong});
    let answer_path = format!("/sessions/{sid}/answers");
    let (a, b) = tokio::join!(
        request(&app, "POST", &answer_path, Some(body.clone())),
        request(&app, "POST", &answer_path, Some(body)),
    );
    assert_eq!(a.0, StatusCode::OK);
    assert_eq!(a, b);
    assert_eq!(a.1["questions"][0]["response"]["correct"], false);
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active, a.1);
    let (_, p) = request(&app, "GET", "/progress", None).await;
    assert_eq!(p["attempts"], 1);
    assert_eq!(p["mistakes"], 1);
    let next = json!({"question_id":session["questions"][0]["id"]});
    let first = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/next"),
        Some(next.clone()),
    )
    .await;
    let retry = request(&app, "POST", &format!("/sessions/{sid}/next"), Some(next)).await;
    assert_eq!(first, retry);
    assert_eq!(first.1["cursor"], 1);
    let invalid = json!({"question_id":session["questions"][1]["id"],"selected":"unknown"});
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/sessions/{sid}/answers"),
            Some(invalid)
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(count, 1);
}
#[tokio::test]
async fn review_lifecycle_and_due_quiz_answer() {
    let (mut state, _) = setup().await;
    let clock = Arc::new(AtomicI64::new(1000));
    let c = clock.clone();
    state.clock = Arc::new(move || c.load(Ordering::SeqCst));
    let app = api::router(state.clone(), vec![]);
    let id = create(&app).await;
    let s = quiz(&app, &id).await;
    let sid = s["id"].as_str().unwrap();
    let good = expected(&state, sid, 0).await;
    let wrong = s["questions"][0]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] != good)
        .unwrap()["id"]
        .clone();
    request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":s["questions"][0]["id"],"selected":wrong})),
    )
    .await;
    for _ in 0..2 {
        let (status, s) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(s["questions"].as_array().unwrap().len(), 1);
        let sid = s["id"].as_str().unwrap();
        let good = expected(&state, sid, 0).await;
        assert_eq!(
            request(
                &app,
                "POST",
                &format!("/sessions/{sid}/answers"),
                Some(json!({"question_id":s["questions"][0]["id"],"selected":good}))
            )
            .await
            .0,
            StatusCode::OK
        );
    }
    let (_, p) = request(&app, "GET", "/progress", None).await;
    assert_eq!(p["mistakes"], 0);
    assert_eq!(p["due"], 0);
    assert_eq!(p["scheduled"], 1);
    assert_eq!(p["next_due_at"], 1000 + 86_400_000);
    clock.store(1000 + 86_400_000, Ordering::SeqCst);
    let (_, p) = request(&app, "GET", "/progress", None).await;
    assert_eq!(p["due"], 1);
    // Due answers in ordinary quiz rounds advance the same schedule.
    let s = quiz(&app, &id).await;
    let sid = s["id"].as_str().unwrap();
    for (i, q) in s["questions"].as_array().unwrap().iter().enumerate() {
        let good = expected(&state, sid, i).await;
        request(
            &app,
            "POST",
            &format!("/sessions/{sid}/answers"),
            Some(json!({"question_id":q["id"],"selected":good})),
        )
        .await;
        request(
            &app,
            "POST",
            &format!("/sessions/{sid}/next"),
            Some(json!({"question_id":q["id"]})),
        )
        .await;
    }
    let (_, p) = request(&app, "GET", "/progress", None).await;
    assert_eq!(p["due"], 0);
    assert_eq!(p["reviews"][0]["state"]["stage"], 1);
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active, Value::Null);
}
#[tokio::test]
async fn editing_resets_changed_items_only_and_preserves_history() {
    let (state, app) = setup().await;
    let id = create(&app).await;
    for local in ["fr", "de"] {
        sqlx::query("INSERT INTO reviews(task_id,state) VALUES(?,?)")
            .bind(format!("{id}:{local}"))
            .bind(r#"{"status":"correction","streak":1}"#)
            .execute(&state.db)
            .await
            .unwrap();
    }
    let s = quiz(&app, &id).await;
    let sid = s["id"].as_str().unwrap();
    let good = expected(&state, sid, 0).await;
    request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":s["questions"][0]["id"],"selected":good})),
    )
    .await;
    let mut changed = content();
    changed["title"] = json!("Neuer Titel");
    changed["items"][0]["wikipedia_url"] = json!("https://de.wikipedia.org/wiki/Frankreich");
    changed["items"][1]["answer"] = json!("Bonn");
    assert_eq!(
        request(&app, "PUT", &format!("/collections/{id}"), Some(changed))
            .await
            .0,
        StatusCode::OK
    );
    let review_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reviews")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(review_count, 1);
    let version: i64 = sqlx::query_scalar("SELECT version FROM tasks WHERE id=?")
        .bind(format!("{id}:fr"))
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(version, 1);
    let version: i64 = sqlx::query_scalar("SELECT version FROM tasks WHERE id=?")
        .bind(format!("{id}:de"))
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(version, 2);
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active, Value::Null);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(count, 1);
    assert_eq!(
        request(&app, "DELETE", &format!("/collections/{id}"), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (_, collections) = request(&app, "GET", "/collections", None).await;
    assert_eq!(collections.as_array().unwrap().len(), 1);
    let (_, p) = request(&app, "GET", "/progress", None).await;
    assert_eq!(p["attempts"], 1);
    assert_eq!(p["mistakes"], 0);
}
#[tokio::test]
async fn database_failure_rolls_back_answer_and_session() {
    let (state, app) = setup().await;
    let id = create(&app).await;
    let s = quiz(&app, &id).await;
    let sid = s["id"].as_str().unwrap();
    sqlx::query("CREATE TRIGGER fail_review BEFORE INSERT ON reviews BEGIN SELECT RAISE(FAIL,'simulated disk failure'); END").execute(&state.db).await.unwrap();
    let good = expected(&state, sid, 0).await;
    let wrong = s["questions"][0]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] != good)
        .unwrap()["id"]
        .clone();
    let response = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":s["questions"][0]["id"],"selected":wrong})),
    )
    .await;
    assert_eq!(response.0, StatusCode::INTERNAL_SERVER_ERROR);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(count, 0);
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert!(active["questions"][0]["response"].is_null());
}
#[tokio::test]
async fn restart_and_consistent_backup_restore() {
    let dir = tempfile::tempdir().unwrap();
    let database = format!("sqlite://{}", dir.path().join("source.sqlite").display());
    let state = AppState::open(&database, Some("test-token".into()))
        .await
        .unwrap();
    let app = api::router(state.clone(), vec![]);
    let id = create(&app).await;
    let s = quiz(&app, &id).await;
    let backup = dir.path().join("backup.sqlite");
    sqlx::query("VACUUM INTO ?")
        .bind(backup.to_str().unwrap())
        .execute(&state.db)
        .await
        .unwrap();
    drop(app);
    state.db.close().await;
    for path in [database, format!("sqlite://{}", backup.display())] {
        let reopened = AppState::open(&path, Some("test-token".into()))
            .await
            .unwrap();
        let app = api::router(reopened.clone(), vec![]);
        let (_, active) = request(&app, "GET", "/sessions/active", None).await;
        assert_eq!(active["id"], s["id"]);
        let (_, collections) = request(&app, "GET", "/collections", None).await;
        assert_eq!(collections.as_array().unwrap().len(), 2);
        reopened.db.close().await;
    }
}
#[tokio::test]
async fn geography_uses_bundled_countries_and_region_filters() {
    let (_, app) = setup().await;
    let (status, s) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":"countries","region":"Europa"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(s["questions"].as_array().unwrap().len(), 10);
    let sid = s["id"].as_str().unwrap();
    let (status, s) = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":s["questions"][0]["id"],"selected":"not-a-country"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{s}");
    assert_eq!(
        request(&app, "DELETE", "/collections/countries", None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
}

fn map_collection() -> Value {
    json!({"schema_version":1,"task_type":"map","title":"Kartenfragen","items":[{"id":"germany","question":"Wo liegt Deutschland?","map_id":"world","answer_feature_id":"de","viewport_id":"Europa"}]})
}

#[tokio::test]
async fn map_assets_are_authenticated_versioned_and_cacheable() {
    let (_, app) = setup().await;
    let (_, catalog) = request(&app, "GET", "/maps", None).await;
    let version = catalog[0]["version"].as_str().unwrap();
    assert_eq!(version.len(), 64);
    for suffix in ["", "/svg"] {
        let path = format!("/api/v1/maps/world/{version}{suffix}");
        let response = app
            .clone()
            .oneshot(Request::builder().uri(&path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert!(!response.headers().contains_key("cache-control"));
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(&path)
                    .header("Authorization", "Bearer test-token")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()["cache-control"],
            "private, max-age=31536000, immutable"
        );
        let content_type = response.headers()["content-type"]
            .to_str()
            .unwrap()
            .to_owned();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        if suffix.is_empty() {
            let definition: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(definition["version"], version);
            assert!(
                definition["features"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|f| f["id"] == "de")
            );
            assert!(definition["viewports"]["Europa"].is_object());
        } else {
            assert_eq!(content_type, "image/svg+xml");
            assert!(
                std::str::from_utf8(&bytes)
                    .unwrap()
                    .contains("data-feature-id=\"de\"")
            );
        }
    }
    for path in ["/maps/world/missing", "/maps/missing/missing/svg"] {
        assert_eq!(
            request(&app, "GET", path, None).await.0,
            StatusCode::NOT_FOUND
        );
    }
}

#[tokio::test]
async fn map_import_quiz_feedback_reviews_and_updates() {
    let (state, app) = setup().await;
    for (field, value) in [
        ("map_id", "missing"),
        ("answer_feature_id", "missing"),
        ("viewport_id", "missing"),
    ] {
        let mut invalid = map_collection();
        invalid["items"][0][field] = json!(value);
        assert_eq!(
            request(&app, "POST", "/collections/import", Some(invalid))
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        request(&app, "GET", "/collections", None)
            .await
            .1
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let (status, collection) =
        request(&app, "POST", "/collections/import", Some(map_collection())).await;
    assert_eq!(status, StatusCode::CREATED, "{collection}");
    assert_eq!(collection["task_type"], "map");
    assert_eq!(collection["quiz_ready"], true);
    let id = collection["id"].as_str().unwrap();
    assert_eq!(
        request(&app, "GET", &format!("/collections/{id}/export"), None)
            .await
            .1,
        map_collection()
    );
    let session = quiz(&app, id).await;
    let sid = session["id"].as_str().unwrap();
    let q = &session["questions"][0];
    assert_eq!(q["map"]["id"], "world");
    assert_eq!(q["map"]["viewport_id"], "Europa");
    assert!(q.get("expected").is_none());
    assert!(q.get("answer_feature_id").is_none());
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/sessions/{sid}/answers"),
            Some(json!({"question_id":q["id"],"selected":"missing"}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (status, answered) = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":q["id"],"selected":"fr"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answered["questions"][0]["response"]["expected"], "de");
    assert_eq!(
        answered["questions"][0]["response"]["answer_label"],
        "Deutschland"
    );
    assert_eq!(
        request(&app, "GET", "/progress", None).await.1["mistakes"],
        1
    );
    let (_, review) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
    assert_eq!(review["questions"][0]["task_type"], "map");
    let mut changed = map_collection();
    changed["title"] = json!("Neuer Titel");
    changed["items"][0]["wikipedia_url"] = json!("https://de.wikipedia.org/wiki/Deutschland");
    assert_eq!(
        request(
            &app,
            "PUT",
            &format!("/collections/{id}"),
            Some(changed.clone())
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        request(&app, "GET", "/progress", None).await.1["mistakes"],
        1
    );
    let (_, review) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
    let rsid = review["id"].as_str().unwrap();
    let (_, answered) = request(
        &app,
        "POST",
        &format!("/sessions/{rsid}/answers"),
        Some(json!({"question_id":review["questions"][0]["id"],"selected":"de"})),
    )
    .await;
    assert_eq!(answered["questions"][0]["response"]["correct"], true);
    changed["items"][0]["answer_feature_id"] = json!("fr");
    request(&app, "PUT", &format!("/collections/{id}"), Some(changed)).await;
    assert_eq!(
        request(&app, "GET", "/progress", None).await.1["mistakes"],
        0
    );
    assert_eq!(
        request(&app, "GET", "/sessions/active", None).await.1,
        Value::Null
    );
    assert_eq!(
        request(&app, "PUT", &format!("/collections/{id}"), Some(content()))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let attempts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(attempts, 2);
}

#[tokio::test]
async fn legacy_country_sessions_load_without_map_reference() {
    let (state, app) = setup().await;
    let session = quiz(&app, "countries").await;
    let sid = session["id"].as_str().unwrap();
    let stored: String = sqlx::query_scalar("SELECT state FROM sessions WHERE id=?")
        .bind(sid)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let mut stored: Value = serde_json::from_str(&stored).unwrap();
    for q in stored["questions"].as_array_mut().unwrap() {
        q.as_object_mut().unwrap().remove("map");
    }
    sqlx::query("UPDATE sessions SET state=? WHERE id=?")
        .bind(stored.to_string())
        .bind(sid)
        .execute(&state.db)
        .await
        .unwrap();
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active["questions"][0]["map"]["id"], "world");
    let expected = stored["questions"][0]["expected"].clone();
    let (_, answered) = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":active["questions"][0]["id"],"selected":expected})),
    )
    .await;
    assert_eq!(answered["questions"][0]["response"]["correct"], true);
}

#[tokio::test]
async fn covers_round_trip_for_both_collection_kinds_and_updates_are_atomic() {
    let (_, app) = setup().await;
    for mut document in [content(), map_collection()] {
        document["cover_image"] = json!("https://images.example.org/cover.webp");
        let (status, collection) =
            request(&app, "POST", "/collections/import", Some(document.clone())).await;
        assert_eq!(status, StatusCode::CREATED, "{collection}");
        let id = collection["id"].as_str().unwrap();
        let path = format!("/collections/{id}");
        assert_eq!(
            request(&app, "GET", &path, None).await.1["cover_image"],
            document["cover_image"]
        );
        let exported = request(&app, "GET", &format!("{path}/export"), None)
            .await
            .1;
        if document["task_type"] == "multiple_choice" {
            document["answer_style"] = json!("multiple_choice");
        }
        assert_eq!(exported, document);
        assert_eq!(
            request(&app, "POST", "/collections/import", Some(exported))
                .await
                .0,
            StatusCode::CREATED
        );
        let mut invalid = document.clone();
        invalid["cover_image"] = json!("javascript:alert(1)");
        assert_eq!(
            request(&app, "PUT", &path, Some(invalid)).await.0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(request(&app, "GET", &path, None).await.1, collection);
        document.as_object_mut().unwrap().remove("cover_image");
        assert_eq!(
            request(&app, "PUT", &path, Some(document)).await.1["cover_image"],
            Value::Null
        );
    }
}

#[tokio::test]
async fn cover_endpoint_preserves_progress_task_versions_and_active_sessions() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let (state, app) = setup().await;
    let id = create(&app).await;
    let session = quiz(&app, &id).await;
    let sid = session["id"].as_str().unwrap();
    let answer = expected(&state, sid, 0).await;
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/sessions/{sid}/answers"),
            Some(json!({"question_id":session["questions"][0]["id"],"selected":answer}))
        )
        .await
        .0,
        StatusCode::OK
    );
    let progress = request(&app, "GET", "/progress", None).await.1;
    let active = request(&app, "GET", "/sessions/active", None).await.1;
    let tasks: Vec<(String, i64, String)> =
        sqlx::query_as("SELECT id,version,payload FROM tasks ORDER BY id")
            .fetch_all(&state.db)
            .await
            .unwrap();
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(64, 32)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let embedded = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes.into_inner())
    );
    let path = format!("/collections/{id}/cover");
    let mut cover_only = content();
    cover_only["cover_image"] = json!("https://images.example.org/from-editor.png");
    assert_eq!(
        request(&app, "PUT", &format!("/collections/{id}"), Some(cover_only))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        request(&app, "GET", "/sessions/active", None).await.1,
        active
    );
    for cover in [
        json!(embedded),
        json!("https://images.example.org/replacement.jpg"),
        Value::Null,
    ] {
        let (status, updated) =
            request(&app, "PUT", &path, Some(json!({"cover_image":cover}))).await;
        assert_eq!(status, StatusCode::OK, "{updated}");
        assert_eq!(updated["cover_image"], cover);
        assert_eq!(
            request(&app, "GET", "/sessions/active", None).await.1,
            active
        );
        let mut current_progress = request(&app, "GET", "/progress", None).await.1;
        current_progress["server_time"] = progress["server_time"].clone();
        assert_eq!(current_progress, progress);
        let current: Vec<(String, i64, String)> =
            sqlx::query_as("SELECT id,version,payload FROM tasks ORDER BY id")
                .fetch_all(&state.db)
                .await
                .unwrap();
        assert_eq!(current, tasks);
        let export = request(&app, "GET", &format!("/collections/{id}/export"), None)
            .await
            .1;
        assert_eq!(export["cover_image"], cover);
        let (_, other_app) = setup().await;
        assert_eq!(
            request(&other_app, "POST", "/collections/import", Some(export))
                .await
                .0,
            StatusCode::CREATED
        );
    }
    for invalid in [
        json!({"cover_image":"data:image/png;base64,bm90LWltYWdl"}),
        json!({"cover_image":12}),
    ] {
        assert_eq!(
            request(&app, "PUT", &path, Some(invalid)).await.0,
            StatusCode::BAD_REQUEST
        );
    }
    assert!(
        !request(&app, "PUT", &path, Some(json!({})))
            .await
            .0
            .is_success()
    );
    assert_eq!(
        request(
            &app,
            "PUT",
            "/collections/countries/cover",
            Some(json!({"cover_image":null}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        request(
            &app,
            "PUT",
            "/collections/missing/cover",
            Some(json!({"cover_image":null}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        request(&app, "GET", &format!("/collections/{id}"), None)
            .await
            .1["cover_image"],
        Value::Null
    );
}

#[tokio::test]
async fn typed_lists_roundtrip_and_preserve_sessions_reviews_and_progress() {
    let (state, app) = setup().await;
    let mut input = content();
    input["answer_style"] = json!("typed");
    input["items"] = json!([{"id":"de","question":"Hauptstadt Deutschlands?","answer":"Berlin"}]);
    let (status, list) = request(&app, "POST", "/collections/import", Some(input.clone())).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(list["quiz_ready"], true);
    let id = list["id"].as_str().unwrap();
    let (_, export) = request(&app, "GET", &format!("/collections/{id}/export"), None).await;
    assert_eq!(export, input);
    assert_eq!(
        request(&app, "POST", "/collections/import", Some(export))
            .await
            .0,
        StatusCode::CREATED
    );
    let session = quiz(&app, id).await;
    let sid = session["id"].as_str().unwrap();
    let q = &session["questions"][0];
    assert_eq!(q["answer_style"], "typed");
    assert_eq!(q["options"], json!([]));
    assert!(q.get("expected").is_none());
    assert!(q.get("answer_label").is_none());
    let path = format!("/sessions/{sid}/answers");
    for selected in [" ".to_string(), "a".repeat(501)] {
        assert_eq!(
            request(
                &app,
                "POST",
                &path,
                Some(json!({"question_id":q["id"],"selected":selected}))
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }
    input["answer_style"] = json!("multiple_choice");
    let (status, changed) = request(
        &app,
        "PUT",
        &format!("/collections/{id}"),
        Some(input.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(changed["quiz_ready"], false);
    assert_eq!(
        request(&app, "GET", "/sessions/active", None).await.1,
        session
    );
    let wrong = json!({"question_id":q["id"],"selected":"Hamburg"});
    let result = request(&app, "POST", &path, Some(wrong.clone())).await;
    assert_eq!(result.0, StatusCode::OK);
    assert_eq!(result.1["questions"][0]["response"]["correct"], false);
    assert_eq!(request(&app, "POST", &path, Some(wrong)).await, result);
    assert_eq!(
        request(&app, "GET", "/sessions/active", None).await.1,
        result.1
    );
    let (_, progress) = request(&app, "GET", "/progress", None).await;
    assert_eq!(progress["attempts"], 1);
    assert_eq!(progress["available_reviews"], 1);
    let (_, review) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
    assert_eq!(review["questions"][0]["answer_style"], "typed");
    let rpath = format!("/sessions/{}/answers", review["id"].as_str().unwrap());
    let body = json!({"question_id":review["questions"][0]["id"],"selected":"  BERLNI  "});
    let (status, answered) = request(&app, "POST", &rpath, Some(body)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answered["questions"][0]["response"]["correct"], true);
    assert_eq!(
        answered["questions"][0]["response"]["answer_label"],
        "Berlin"
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(count, 2);
    let version: i64 = sqlx::query_scalar("SELECT version FROM tasks WHERE collection_id=?")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(version, 1);
    // Cover-only updates must preserve the saved style.
    input["answer_style"] = json!("typed");
    request(&app, "PUT", &format!("/collections/{id}"), Some(input)).await;
    let (status, covered) = request(
        &app,
        "PUT",
        &format!("/collections/{id}/cover"),
        Some(json!({"cover_image":null})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(covered["answer_style"], "typed");
}

#[tokio::test]
async fn legacy_lists_default_to_multiple_choice_and_unknown_styles_fail() {
    let (_, app) = setup().await;
    let id = create(&app).await;
    assert_eq!(
        request(&app, "GET", &format!("/collections/{id}"), None)
            .await
            .1["answer_style"],
        "multiple_choice"
    );
    assert_eq!(
        quiz(&app, &id).await["questions"][0]["answer_style"],
        "multiple_choice"
    );
    let mut input = content();
    input["answer_style"] = json!("unknown");
    assert!(
        request(&app, "POST", "/collections", Some(input))
            .await
            .0
            .is_client_error()
    );
}

#[tokio::test]
async fn later_quizzes_cannot_change_existing_review_style() {
    let (state, app) = setup().await;
    let id = create(&app).await;
    let session = quiz(&app, &id).await;
    let sid = session["id"].as_str().unwrap();
    let q = &session["questions"][0];
    let good = expected(&state, sid, 0).await;
    let wrong = q["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] != good)
        .unwrap()["id"]
        .clone();
    assert_eq!(
        request(
            &app,
            "POST",
            &format!("/sessions/{sid}/answers"),
            Some(json!({"question_id":q["id"],"selected":wrong}))
        )
        .await
        .0,
        StatusCode::OK
    );
    let mut input = content();
    input["answer_style"] = json!("typed");
    assert_eq!(
        request(&app, "PUT", &format!("/collections/{id}"), Some(input))
            .await
            .0,
        StatusCode::OK
    );
    let typed = quiz(&app, &id).await;
    for tq in typed["questions"].as_array().unwrap() {
        let path = format!("/sessions/{}/answers", typed["id"].as_str().unwrap());
        assert_eq!(
            request(
                &app,
                "POST",
                &path,
                Some(json!({"question_id":tq["id"],"selected":"Wrong answer"}))
            )
            .await
            .0,
            StatusCode::OK
        );
        assert_eq!(
            request(
                &app,
                "POST",
                &format!("/sessions/{}/next", typed["id"].as_str().unwrap()),
                Some(json!({"question_id":tq["id"]}))
            )
            .await
            .0,
            StatusCode::OK
        );
    }
    let (_, review) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
    let original = review["questions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["prompt"] == q["prompt"])
        .unwrap();
    assert_eq!(original["answer_style"], "multiple_choice");
    assert!(!original["options"].as_array().unwrap().is_empty());
}
