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

const BUILTIN_COLLECTION_COUNT: usize = 11;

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

async fn answer_and_continue(app: &Router, session: &Value, selected: &str) -> Value {
    let id = session["id"].as_str().unwrap();
    let question_id = &session["questions"][session["cursor"].as_u64().unwrap() as usize]["id"];
    let (status, response) = request(
        app,
        "POST",
        &format!("/sessions/{id}/answers"),
        Some(json!({"question_id": question_id, "selected": selected})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    let (status, response) = request(
        app,
        "POST",
        &format!("/sessions/{id}/next"),
        Some(json!({"question_id": question_id})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    response
}

fn gb_archive(edit: impl FnOnce(&mut Value)) -> Vec<u8> {
    use std::io::{Cursor, Write};
    use zip::{ZipWriter, write::SimpleFileOptions};

    let mut manifest: Value =
        serde_json::from_str(include_str!("../data/packages/gb/manifest.json")).unwrap();
    manifest["credits"] = json!("Original map");
    for layer in manifest["layers"].as_array_mut().unwrap() {
        for item in layer["items"].as_array_mut().unwrap() {
            item.as_object_mut().unwrap().remove("image");
        }
    }
    edit(&mut manifest);
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file("manifest.json", SimpleFileOptions::default())
        .unwrap();
    serde_json::to_writer(&mut zip, &manifest).unwrap();
    zip.start_file("map.svg", SimpleFileOptions::default())
        .unwrap();
    zip.write_all(include_bytes!("../data/packages/gb/map.svg"))
        .unwrap();
    zip.finish().unwrap().into_inner()
}

#[test]
fn package_length_requires_positive_kilometres() {
    for bad in [json!("346 km"), json!(0), json!(-1)] {
        let bytes = gb_archive(|doc| doc["layers"][2]["items"][0]["length_km"] = bad);
        assert!(revistide_server::packages::parse(&bytes, "pack-gb", true).is_err());
    }
}

#[test]
fn package_elevation_requires_whole_metres() {
    for bad in [json!("1345 m"), json!(1.5)] {
        let bytes = gb_archive(|doc| doc["layers"][3]["items"][0]["elevation_m"] = bad);
        assert!(revistide_server::packages::parse(&bytes, "pack-gb", true).is_err());
    }
}

#[test]
fn population_mode_requires_counts_and_years() {
    for (key, bad) in [
        ("population", json!(0)),
        ("population_year", Value::Null),
        ("population", json!(1.5)),
    ] {
        let bytes = gb_archive(|doc| doc["layers"][1]["items"][0][key] = bad);
        assert!(revistide_server::packages::parse(&bytes, "pack-gb", true).is_err());
    }
}

#[tokio::test]
async fn updating_one_population_only_changes_its_question_version() {
    use revistide_server::packages;
    let (state, _) = setup().await;
    let bytes = gb_archive(|doc| doc["layers"][1]["items"][0]["population"] = json!(8000000));
    let old = packages::parse(&bytes, "pack-gb", true).unwrap();
    let mut tx = state.db.begin().await.unwrap();
    packages::install(&mut tx, &old, Some(&bytes))
        .await
        .unwrap();
    sqlx::query(
        "CREATE TEMP TABLE previous AS SELECT id,version FROM tasks WHERE collection_id='pack-gb'",
    )
    .execute(&mut *tx)
    .await
    .unwrap();
    packages::seed(&mut tx).await.unwrap();
    let changed = sqlx::query_scalar::<_, String>(
        "SELECT local_id FROM tasks JOIN previous USING(id) WHERE tasks.version<>previous.version",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    assert_eq!(changed, ["population:city-london"]);
}

#[tokio::test]
async fn adding_card_details_and_populations_keeps_a_running_quiz_answerable() {
    use revistide_server::packages;
    let (state, app) = setup().await;
    let bytes = gb_archive(|manifest| {
        manifest["modes"]
            .as_array_mut()
            .unwrap()
            .retain(|m| m["format"] != "population");
        for item in manifest["layers"][2]["items"].as_array_mut().unwrap() {
            item.as_object_mut().unwrap().remove("length_km");
        }
        for item in manifest["layers"][3]["items"].as_array_mut().unwrap() {
            item.as_object_mut().unwrap().remove("elevation_m");
        }
        for item in manifest["layers"][1]["items"].as_array_mut().unwrap() {
            for key in ["population", "population_year", "population_area"] {
                item.as_object_mut().unwrap().remove(key);
            }
        }
    });
    let old = packages::parse(&bytes, "pack-gb", true).unwrap();
    let mut tx = state.db.begin().await.unwrap();
    packages::install(&mut tx, &old, Some(&bytes))
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let (_, session) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({
            "mode":"quiz", "collection_id":"pack-gb", "topic":"sight"
        })),
    )
    .await;
    let correct = expected(&state, session["id"].as_str().unwrap(), 0).await;
    let mut tx = state.db.begin().await.unwrap();
    packages::seed(&mut tx).await.unwrap();
    tx.commit().await.unwrap();
    answer_and_continue(&app, &session, &correct).await;
}

#[tokio::test]
async fn gb_population_retries_only_the_missed_city() {
    let (state, app) = setup().await;
    let (status, session) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({
            "mode": "quiz", "collection_id": "pack-gb", "topic": "population", "question_count": 1
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let id = session["id"].as_str().unwrap();
    let q = &session["questions"][0];
    assert!(q["package"]["target"].is_null());
    let correct = expected(&state, id, 0).await;
    let wrong = q["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] != correct)
        .unwrap();
    let finished = answer_and_continue(&app, &session, wrong["id"].as_str().unwrap()).await;
    assert_eq!(finished["completed"], true);
    assert!(
        finished["questions"][0]["package"]["target"]
            .as_str()
            .unwrap()
            .starts_with("city-")
    );
    let (status, retry) = request(&app, "POST", &format!("/sessions/{id}/retry"), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(retry["questions"][0]["prompt"], q["prompt"]);
    assert_eq!(retry["questions"][0]["package"]["format"], "population");
    let correct = expected(&state, retry["id"].as_str().unwrap(), 0).await;
    let result = answer_and_continue(&app, &retry, &correct).await;
    assert_eq!(result["questions"][0]["response"]["correct"], true);
}

#[tokio::test]
async fn gb_mix_balances_map_modes_and_retries_the_original_question() {
    check_package_mix(
        "pack-gb",
        &["map", "city", "river", "mountain", "sight"],
        10,
    )
    .await;
}

#[tokio::test]
async fn faroe_mix_balances_map_modes_and_retries_the_original_question() {
    check_package_mix("pack-faroe", &["island", "place", "sight"], 10).await;
}

#[tokio::test]
async fn mv_mix_balances_map_modes_and_retries_the_original_question() {
    check_package_mix(
        "pack-mv",
        &["map", "city", "island", "lake", "river", "nature", "sight"],
        15,
    )
    .await;
}

async fn check_package_mix(id: &str, layers: &[&str], size: usize) {
    let (state, app) = setup().await;
    let (status, mut session) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":id,"topic":"mix","question_count":size})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{session}");
    let questions = session["questions"].as_array().unwrap();
    assert_eq!(questions.len(), size);
    assert!(questions.iter().all(|q| q["package"]["format"] == "map"));
    for &layer in layers {
        let count = questions
            .iter()
            .filter(|question| question["package"]["layer"] == layer)
            .count();
        assert!((size / layers.len()..=size.div_ceil(layers.len())).contains(&count));
    }

    let missed = questions[0].clone();
    let other = questions
        .iter()
        .skip(1)
        .position(|question| question["package"]["layer"] == missed["package"]["layer"])
        .unwrap()
        + 1;
    let session_id = session["id"].as_str().unwrap().to_owned();
    let wrong = expected(&state, &session_id, other).await;
    while session["completed"] == false {
        let index = session["cursor"].as_u64().unwrap() as usize;
        let correct = expected(&state, &session_id, index).await;
        let selected = if index == 0 { &wrong } else { &correct };
        session = answer_and_continue(&app, &session, selected).await;
    }

    let (status, retry) =
        request(&app, "POST", &format!("/sessions/{session_id}/retry"), None).await;
    assert_eq!(status, StatusCode::OK, "{retry}");
    let questions = retry["questions"].as_array().unwrap();
    assert_eq!(questions.len(), 1);
    for key in ["prompt", "topic", "package"] {
        assert_eq!(questions[0][key], missed[key]);
    }
}

#[tokio::test]
async fn mixed_quiz_retries_only_misses_with_original_styles_and_updates_progress() {
    let (state, app) = setup().await;
    let choices_id = create(&app).await;
    let mut typed = content();
    typed["title"] = json!("Texteingabe");
    typed["answer_style"] = json!("typed");
    let (status, typed) = request(&app, "POST", "/collections", Some(typed)).await;
    assert_eq!(status, StatusCode::CREATED, "{typed}");
    let (status, mut quiz) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode": "quiz", "all_collections": true, "question_count": 1})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{quiz}");
    let source_id = quiz["id"].as_str().unwrap().to_owned();
    let retry_path = format!("/sessions/{source_id}/retry");
    assert_eq!(
        request(&app, "POST", &retry_path, None).await.0,
        StatusCode::CONFLICT
    );

    let mut misses = Vec::new();
    while quiz["completed"] == false {
        let index = quiz["cursor"].as_u64().unwrap() as usize;
        let q = &quiz["questions"][index];
        let correct = expected(&state, &source_id, index).await;
        let selected = if q["collection_id"] == typed["id"] {
            misses.push(q.clone());
            "Falsch"
        } else if q["collection_id"] == choices_id {
            misses.push(q.clone());
            q["options"]
                .as_array()
                .unwrap()
                .iter()
                .find_map(|option| option["id"].as_str().filter(|id| *id != correct))
                .unwrap()
        } else {
            &correct
        };
        quiz = answer_and_continue(&app, &quiz, selected).await;
    }
    assert_eq!(misses.len(), 2);

    let (status, mut retry) = request(&app, "POST", &retry_path, None).await;
    assert_eq!(status, StatusCode::OK, "{retry}");
    assert_eq!(retry["retry_of"], source_id);
    assert_eq!(retry["all_collections"], true);
    assert_eq!(retry["question_count"], quiz["question_count"]);
    assert_eq!(retry["questions"].as_array().unwrap().len(), 2);
    for missed in &misses {
        let fresh = retry["questions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|q| q["collection_id"] == missed["collection_id"])
            .unwrap();
        for key in ["prompt", "topic", "answer_style"] {
            assert_eq!(fresh[key], missed[key]);
        }
        assert_ne!(fresh["id"], missed["id"]);
        assert!(fresh["response"].is_null());
        assert!(fresh.get("expected").is_none());
    }
    assert_eq!(request(&app, "POST", &retry_path, None).await.1, retry);
    assert_eq!(
        request(&app, "GET", "/sessions/active", None).await.1,
        retry
    );

    let retry_id = retry["id"].as_str().unwrap().to_owned();
    while retry["completed"] == false {
        let index = retry["cursor"].as_u64().unwrap() as usize;
        let correct = expected(&state, &retry_id, index).await;
        let selected = if retry["questions"][index]["collection_id"] == typed["id"] {
            "Falsch"
        } else {
            &correct
        };
        retry = answer_and_continue(&app, &retry, selected).await;
    }
    let (status, final_retry) =
        request(&app, "POST", &format!("/sessions/{retry_id}/retry"), None).await;
    assert_eq!(status, StatusCode::OK, "{final_retry}");
    assert_eq!(final_retry["questions"].as_array().unwrap().len(), 1);
    assert_eq!(final_retry["questions"][0]["collection_id"], typed["id"]);
    assert_eq!(
        request(&app, "POST", &retry_path, None).await.0,
        StatusCode::CONFLICT
    );
    let final_id = final_retry["id"].as_str().unwrap();
    let correct = expected(&state, final_id, 0).await;
    let result = answer_and_continue(&app, &final_retry, &correct).await;
    assert_eq!(result["completed"], true);
    assert_eq!(
        request(&app, "POST", &format!("/sessions/{final_id}/retry"), None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let practice_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts WHERE practice=1")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(practice_count, 3);
    let (_, progress) = request(&app, "GET", "/progress", None).await;
    assert_eq!(
        progress["attempts"],
        quiz["questions"].as_array().unwrap().len() + 3
    );
    let reviews = progress["reviews"].as_array().unwrap();
    assert_eq!(reviews.len(), 2);
    assert!(
        reviews
            .iter()
            .all(|q| q["state"] == json!({"status": "correction", "streak": 1}))
    );
}

#[tokio::test]
async fn retry_rejects_abandoned_review_and_stale_quiz_sessions() {
    let (state, app) = setup().await;
    let collection_id = create(&app).await;
    let start = || {
        request(
            &app,
            "POST",
            "/sessions",
            Some(json!({
                "mode": "quiz", "collection_id": collection_id, "question_count": 1
            })),
        )
    };
    let (_, abandoned) = start().await;
    let abandoned_path = format!("/sessions/{}", abandoned["id"].as_str().unwrap());
    assert_eq!(
        request(&app, "DELETE", &abandoned_path, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        request(&app, "POST", &format!("{abandoned_path}/retry"), None)
            .await
            .0,
        StatusCode::CONFLICT
    );

    let (_, quiz) = start().await;
    let quiz_id = quiz["id"].as_str().unwrap();
    let correct = expected(&state, quiz_id, 0).await;
    let wrong = quiz["questions"][0]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find_map(|o| o["id"].as_str().filter(|id| *id != correct))
        .unwrap();
    answer_and_continue(&app, &quiz, wrong).await;
    let (status, review) =
        request(&app, "POST", "/sessions", Some(json!({"mode": "review"}))).await;
    assert_eq!(status, StatusCode::OK, "{review}");
    let review_id = review["id"].as_str().unwrap();
    let correct = expected(&state, review_id, 0).await;
    answer_and_continue(&app, &review, &correct).await;
    assert_eq!(
        request(&app, "POST", &format!("/sessions/{review_id}/retry"), None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        request(
            &app,
            "DELETE",
            &format!("/collections/{collection_id}"),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (status, error) = request(&app, "POST", &format!("/sessions/{quiz_id}/retry"), None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(error["error"].as_str().unwrap().contains("entfernt"));
    assert!(
        request(&app, "GET", "/sessions/active", None)
            .await
            .1
            .is_null()
    );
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
    assert_eq!(count, BUILTIN_COLLECTION_COUNT as i64);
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
    assert_eq!(
        collections.as_array().unwrap().len(),
        BUILTIN_COLLECTION_COUNT + 2
    );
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
    assert_eq!(
        collections.as_array().unwrap().len(),
        BUILTIN_COLLECTION_COUNT
    );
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
        assert_eq!(
            collections.as_array().unwrap().len(),
            BUILTIN_COLLECTION_COUNT + 1
        );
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
        BUILTIN_COLLECTION_COUNT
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

#[tokio::test]
async fn world_topics_seed_once_generate_and_balance_without_duplicate_targets() {
    let (state, app) = setup().await;
    api::seed(&state).await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE kind <> 'package'")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(count, 1058);
    let (_, collection) = request(&app, "GET", "/collections/countries", None).await;
    assert_eq!(collection["items"].as_array().unwrap().len(), 198);
    assert_eq!(collection["quiz_topics"].as_array().unwrap().len(), 10);
    for (topic, kind, size) in [
        ("country", "country", 198),
        ("capital", "capital", 198),
        ("flag", "flag", 198),
        ("population", "population", 198),
        ("river", "geographic", 38),
        ("mountain", "geographic", 40),
        ("marine", "geographic", 110),
        ("lake", "geographic", 30),
        ("city", "geographic", 48),
    ] {
        let task_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE kind=? AND (collection_id='countries' OR json_extract(payload,'$.topic')=?)").bind(kind).bind(topic).fetch_one(&state.db).await.unwrap();
        assert!(task_count >= size);
        let (status, session) = request(
            &app,
            "POST",
            "/sessions",
            Some(json!({"mode":"quiz","collection_id":"countries","topic":topic,"region":"Welt"})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{topic}: {session}");
        assert_eq!(session["questions"].as_array().unwrap().len(), 10);
        for q in session["questions"].as_array().unwrap() {
            assert_eq!(q["topic"], topic);
            assert_eq!(q["task_type"], kind);
            assert!(q.get("expected").is_none());
            assert!(q.get("task").is_none());
            if kind == "geographic" {
                let data = geographic_data(&app, q).await;
                assert_eq!(data["features"].as_array().unwrap().len(), size as usize);
            }
            if topic == "flag" {
                assert!(q["flag"].as_str().unwrap().ends_with(".svg"));
            }
            if topic == "population" {
                let options = q["options"].as_array().unwrap();
                let labels = options
                    .iter()
                    .map(|o| o["label"].as_str().unwrap())
                    .collect::<std::collections::HashSet<_>>();
                assert_eq!(labels.len(), 4);
                assert!(q.get("map").is_none());
            }
        }
        let answer = expected(&state, session["id"].as_str().unwrap(), 0).await;
        let (status, result) = request(
            &app,
            "POST",
            &format!("/sessions/{}/answers", session["id"].as_str().unwrap()),
            Some(json!({"question_id":session["questions"][0]["id"],"selected":answer})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{topic}: {result}");
        assert_eq!(result["questions"][0]["response"]["correct"], true);
    }
    for region in ["Welt", "Europa", "Ozeanien"] {
        let (_, session) = request(
            &app,
            "POST",
            "/sessions",
            Some(
                json!({"mode":"quiz","collection_id":"countries","topic":"mixed","region":region}),
            ),
        )
        .await;
        let questions = session["questions"].as_array().unwrap();
        assert_eq!(questions.len(), 10);
        let raw: String = sqlx::query_scalar("SELECT state FROM sessions WHERE id=?")
            .bind(session["id"].as_str().unwrap())
            .fetch_one(&state.db)
            .await
            .unwrap();
        let internal: Value = serde_json::from_str(&raw).unwrap();
        let mut targets = std::collections::HashSet::new();
        let mut topics = std::collections::HashSet::new();
        for q in internal["questions"].as_array().unwrap() {
            let payload = &q["task"]["payload"];
            let target = payload["code"]
                .as_str()
                .unwrap_or(q["task"]["local_id"].as_str().unwrap());
            assert!(targets.insert(target));
            let public = questions.iter().find(|p| p["id"] == q["id"]).unwrap();
            topics.insert(public["topic"].as_str().unwrap());
            if region != "Welt" {
                assert_ne!(public["topic"], "marine");
                assert_eq!(payload["continent"], region);
            }
        }
        assert_eq!(topics.len(), if region == "Welt" { 9 } else { 8 });
    }
    let (_, marine) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":"countries","topic":"marine","region":"Europa"})),
    )
    .await;
    assert_eq!(marine["region"], "Welt");
    let (status, _) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":"countries","topic":"unknown"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

fn point_content() -> Value {
    json!({"schema_version":1,"task_type":"point_location","title":"Sehenswürdigkeiten","items":[
        {"id":"eiffel","name":"Eiffelturm","latitude":48.8584,"longitude":2.2945,"continent":"Europa","description":"In Paris","wikipedia_url":"https://de.wikipedia.org/wiki/Eiffelturm"},
        {"id":"liberty","name":"Freiheitsstatue","latitude":40.6892,"longitude":-74.0445,"continent":"Nordamerika"}]})
}
#[tokio::test]
async fn point_lists_roundtrip_snapshot_review_and_content_changes() {
    let (state, app) = setup().await;
    let (status, c) = request(&app, "POST", "/collections/import", Some(point_content())).await;
    assert_eq!(status, StatusCode::CREATED, "{c}");
    let id = c["id"].as_str().unwrap();
    let (_, exported) = request(&app, "GET", &format!("/collections/{id}/export"), None).await;
    assert_eq!(
        exported,
        revistide_server::geography::normalize_document(point_content()).unwrap()
    );
    let (_, session) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":id,"region":"Europa"})),
    )
    .await;
    let sid = session["id"].as_str().unwrap();
    let q = &session["questions"][0];
    assert_eq!(session["questions"].as_array().unwrap().len(), 1);
    assert_eq!(q["prompt"], "Wo liegt Eiffelturm?");
    assert_eq!(
        geographic_data(&app, q).await["features"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let (status, _) = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":q["id"],"selected":"de"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let body = json!({"question_id":q["id"],"selected":"liberty"});
    let (_, answered) = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(body.clone()),
    )
    .await;
    assert_eq!(
        answered["questions"][0]["response"]["description"],
        "In Paris"
    );
    request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(body),
    )
    .await;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active, answered);
    let (_, review) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
    assert_eq!(review["questions"][0]["task_type"], "geographic");
    assert_eq!(review["questions"][0]["geo"], q["geo"]);
    let mut changed = point_content();
    changed["items"][0]["description"] = json!("Ein Turm in Paris");
    let (status, _) = request(
        &app,
        "PUT",
        &format!("/collections/{id}"),
        Some(changed.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let version: i64 = sqlx::query_scalar("SELECT version FROM tasks WHERE id=?")
        .bind(format!("{id}:eiffel"))
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(version, 1);
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reviews")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(n, 1);
    changed["items"][0]["latitude"] = json!(49.0);
    request(&app, "PUT", &format!("/collections/{id}"), Some(changed)).await;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reviews")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(n, 0);
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(n, 1);
}
#[tokio::test]
async fn point_import_validation_is_atomic_and_accepts_boundaries_and_shared_coordinates() {
    let (_, app) = setup().await;
    for (key, value) in [
        ("latitude", json!(91)),
        ("longitude", json!(-181)),
        ("name", json!(" ")),
        ("continent", json!("Atlantis")),
        ("wikipedia_url", json!("https://example.com")),
        ("question", json!("")),
        ("latitude", json!("48")),
    ] {
        let mut content = point_content();
        content["items"][1][key] = value;
        let (status, _) = request(&app, "POST", "/collections/import", Some(content)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{key}");
    }
    let (_, collections) = request(&app, "GET", "/collections", None).await;
    assert_eq!(
        collections.as_array().unwrap().len(),
        BUILTIN_COLLECTION_COUNT
    );
    let mut content = point_content();
    content["items"][1]["id"] = json!("eiffel");
    assert_eq!(
        request(&app, "POST", "/collections/import", Some(content))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut content = point_content();
    for item in content["items"].as_array_mut().unwrap() {
        item["latitude"] = json!(90);
        item["longitude"] = json!(-180);
    }
    assert_eq!(
        request(&app, "POST", "/collections/import", Some(content))
            .await
            .0,
        StatusCode::CREATED
    );
}

#[tokio::test]
async fn learning_catalog_exposes_builtins_and_live_custom_points_without_recording_attempts() {
    let (state, app) = setup().await;
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/learning/layers")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let (status, layers) = request(&app, "GET", "/learning/layers", None).await;
    assert_eq!(status, StatusCode::OK);
    let layers = layers.as_array().unwrap();
    assert_eq!(layers.len(), 6);
    for (id, count) in [
        ("country", 198),
        ("river", 38),
        ("mountain", 40),
        ("marine", 110),
        ("lake", 30),
        ("city", 48),
    ] {
        let layer = layers
            .iter()
            .find(|l| l["id"] == format!("world:{id}"))
            .unwrap();
        assert_eq!(layer["features"].as_array().unwrap().len(), count);
        assert!(if id == "country" {
            layer["map"]["version"].as_str().is_some()
        } else {
            layer["geo"]["version"].as_str().is_some()
        });
        for f in layer["features"].as_array().unwrap() {
            assert!(f["label"].as_str().is_some());
            assert!(f["wikipedia_url"].as_str().unwrap().starts_with("https://"));
            assert!(f.get("expected").is_none());
            if ["mountain", "city"].contains(&id) {
                let data = geographic_data(&app, layer).await;
                assert!(data["features"][0]["geometry"]["coordinates"][0].is_number());
            }
        }
    }
    let river = layers.iter().find(|l| l["id"] == "world:river").unwrap();
    assert_eq!(
        geographic_data(&app, river).await["geography"]["fields"][0]["unit"],
        "km"
    );
    let countries = layers.iter().find(|l| l["id"] == "world:country").unwrap();
    assert!(countries["features"][0]["country"]["capitals"].is_array());
    let (_, custom) = request(&app, "POST", "/collections", Some(point_content())).await;
    let id = custom["id"].as_str().unwrap();
    let key = format!("collection:{id}");
    let (_, catalog) = request(&app, "GET", "/learning/layers", None).await;
    let layer = catalog
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["id"] == key)
        .unwrap();
    assert_eq!(layer["title"], "Sehenswürdigkeiten");
    assert_eq!(
        geographic_data(&app, layer).await["features"][0]["geometry"]["coordinates"][1],
        48.8584
    );
    let mut changed = point_content();
    changed["title"] = json!("Eigene Orte");
    changed["items"][0]["description"] = json!("Neuer Text");
    request(&app, "PUT", &format!("/collections/{id}"), Some(changed)).await;
    let (_, catalog) = request(&app, "GET", "/learning/layers", None).await;
    let layer = catalog
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["id"] == key)
        .unwrap();
    assert_eq!(layer["title"], "Eigene Orte");
    assert_eq!(layer["features"][0]["description"], "Neuer Text");
    request(&app, "DELETE", &format!("/collections/{id}"), None).await;
    let (_, catalog) = request(&app, "GET", "/learning/layers", None).await;
    assert_eq!(catalog.as_array().unwrap().len(), 6);
    let attempts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(attempts, 0);
    let reviews: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reviews")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(reviews, 0);
}

async fn geographic_data(app: &Router, value: &Value) -> Value {
    let reference = &value["geo"];
    let (status, data) = request(
        app,
        "GET",
        &format!(
            "/geography/{}/{}",
            reference["id"].as_str().unwrap(),
            reference["version"].as_str().unwrap()
        ),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{data}");
    data
}
fn geographic_content() -> Value {
    json!({"schema_version":2,"task_type":"geographic","title":"Gemischte Geografie","items":[
        {"type":"Feature","id":"tower","geometry":{"type":"Point","coordinates":[2.2945,48.8584]},"properties":{"name":"Turm","region":"Europa","height":300}},
        {"type":"Feature","id":"route","geometry":{"type":"MultiLineString","coordinates":[[[0,0],[1,1]],[[2,2],[3,3]]]},"properties":{"name":"Route","region":"Europa"}},
        {"type":"Feature","id":"park","geometry":{"type":"Polygon","coordinates":[[[0,0],[5,0],[5,5],[0,5],[0,0]],[[1,1],[1,2],[2,2],[2,1],[1,1]]]},"properties":{"name":"Park","region":"Europa"}}
    ]})
}
#[tokio::test]
async fn geographic_shapes_roundtrip_snapshots_and_mixed_opt_in() {
    let (state, app) = setup().await;
    let (status, c) = request(&app, "POST", "/collections", Some(geographic_content())).await;
    assert_eq!(status, StatusCode::CREATED, "{c}");
    let id = c["id"].as_str().unwrap();
    assert_eq!(c["task_type"], "geographic");
    assert_eq!(c["geography"]["include_in_mixed"], false);
    let (_, exported) = request(&app, "GET", &format!("/collections/{id}/export"), None).await;
    assert_eq!(exported["items"], geographic_content()["items"]);
    let session = quiz(&app, id).await;
    let q = &session["questions"][0];
    assert_eq!(q["task_type"], "geographic");
    assert!(q.get("expected").is_none());
    let old_data = geographic_data(&app, q).await;
    assert_eq!(old_data["features"].as_array().unwrap().len(), 3);
    let expected = expected(&state, session["id"].as_str().unwrap(), 0).await;
    let (_, answered) = request(
        &app,
        "POST",
        &format!("/sessions/{}/answers", session["id"].as_str().unwrap()),
        Some(json!({"question_id":q["id"],"selected":expected})),
    )
    .await;
    assert_eq!(answered["questions"][0]["response"]["correct"], true);
    let (_, mixed) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":"countries","topic":"mixed"})),
    )
    .await;
    assert!(
        !mixed["questions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|q| q["geo"]["id"] == id)
    );
    let mut changed = exported;
    changed["geography"]["include_in_mixed"] = json!(true);
    changed["geography"]["style"]["color"] = json!("#123456");
    changed["items"][0]["properties"]["description"] = json!("Eine Beschreibung");
    let (status, _) = request(&app, "PUT", &format!("/collections/{id}"), Some(changed)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(geographic_data(&app, q).await, old_data);
    let (_, mixed) = request(
        &app,
        "POST",
        "/sessions",
        Some(json!({"mode":"quiz","collection_id":"countries","topic":"mixed"})),
    )
    .await;
    assert!(
        mixed["questions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|q| q["geo"]["id"] == id)
    );
    let versions: i64 = sqlx::query_scalar("SELECT SUM(version) FROM tasks WHERE collection_id=?")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(versions, 3);
}
#[tokio::test]
async fn geographic_builtin_edits_survive_seed_and_restore_preserves_task_ids() {
    let (state, app) = setup().await;
    let (_, mut c) = request(&app, "GET", "/collections/geo-river", None).await;
    assert_eq!(c["editable"], true);
    assert_eq!(c["origin"], "river");
    let (_, countries) = request(&app, "GET", "/collections/countries", None).await;
    assert_eq!(countries["editable"], false);
    let (_, native) = request(&app, "GET", "/collections/geo-river/export", None).await;
    c = native;
    let original_name = c["items"][0]["properties"]["name"].clone();
    c["items"][0]["properties"]["name"] = json!("Mein Fluss");
    c["title"] = json!("Meine Flüsse");
    assert_eq!(
        request(&app, "PUT", "/collections/geo-river", Some(c))
            .await
            .0,
        StatusCode::OK
    );
    api::seed(&state).await.unwrap();
    let (_, current) = request(&app, "GET", "/collections/geo-river", None).await;
    assert_eq!(current["title"], "Meine Flüsse");
    assert_eq!(current["items"][0]["properties"]["name"], "Mein Fluss");
    let (_, preview) = request(&app, "GET", "/collections/geo-river/baseline", None).await;
    assert_eq!(preview["changes"]["changed"], 1);
    let (status, restored) = request(&app, "POST", "/collections/geo-river/restore", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(restored["items"][0]["properties"]["name"], original_name);
    let id: String = sqlx::query_scalar(
        "SELECT id FROM tasks WHERE collection_id='geo-river' AND local_id='river-nil'",
    )
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(id, "world:river-nil");
    assert_eq!(
        request(&app, "DELETE", "/collections/geo-river", None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (_, archive) = request(&app, "GET", "/collections/archived", None).await;
    assert!(
        archive
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["id"] == "geo-river")
    );
    assert_eq!(
        request(&app, "GET", "/collections/geo-river", None).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        request(&app, "POST", "/collections/geo-river/unarchive", None)
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        request(&app, "DELETE", "/collections/countries", None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        request(&app, "POST", "/collections/countries/restore", None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
}
#[tokio::test]
async fn point_database_migration_preserves_attempts_reviews_and_legacy_session() {
    let (state, app) = setup().await;
    let (_, c) = request(&app, "POST", "/collections", Some(point_content())).await;
    let id = c["id"].as_str().unwrap();
    // Reconstruct the persisted v1 layout, including an open point-question session.
    sqlx::query("UPDATE collections SET geo_settings=NULL WHERE id=?")
        .bind(id)
        .execute(&state.db)
        .await
        .unwrap();
    sqlx::query("DELETE FROM geographic_features WHERE collection_id=?")
        .bind(id)
        .execute(&state.db)
        .await
        .unwrap();
    for item in point_content()["items"].as_array().unwrap() {
        sqlx::query(
            "UPDATE tasks SET kind='point_location',payload=? WHERE collection_id=? AND local_id=?",
        )
        .bind(item.to_string())
        .bind(id)
        .bind(item["id"].as_str().unwrap())
        .execute(&state.db)
        .await
        .unwrap();
    }
    let session = quiz(&app, id).await;
    let q = &session["questions"][0];
    let sid = session["id"].as_str().unwrap();
    assert_eq!(q["task_type"], "point_location");
    let target = expected(&state, sid, 0).await;
    let wrong = if target == "eiffel" {
        "liberty"
    } else {
        "eiffel"
    };
    let (_, answered) = request(
        &app,
        "POST",
        &format!("/sessions/{sid}/answers"),
        Some(json!({"question_id":q["id"],"selected":wrong})),
    )
    .await;
    api::seed(&state).await.unwrap();
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active, answered);
    let (_, c) = request(&app, "GET", &format!("/collections/{id}"), None).await;
    assert_eq!(c["task_type"], "geographic");
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attempts")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reviews")
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let version: i64 = sqlx::query_scalar("SELECT MIN(version) FROM tasks WHERE collection_id=?")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(version, 1);
    let (_, review) = request(&app, "POST", "/sessions", Some(json!({"mode":"review"}))).await;
    assert_eq!(review["questions"][0]["task_type"], "geographic");
    assert_eq!(
        geographic_data(&app, &review["questions"][0]).await["features"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}
#[tokio::test]
async fn geographic_validation_and_bare_geojson_import_are_atomic() {
    let (_, app) = setup().await;
    for geometry in [
        json!({"type":"GeometryCollection","geometries":[]}),
        json!({"type":"Point","coordinates":[181,0]}),
        json!({"type":"LineString","coordinates":[[0,0]]}),
        json!({"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,1]]]}),
    ] {
        let mut input = geographic_content();
        input["items"][0]["geometry"] = geometry;
        assert_eq!(
            request(&app, "POST", "/collections/import", Some(input))
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    let (_, collections) = request(&app, "GET", "/collections", None).await;
    assert_eq!(
        collections.as_array().unwrap().len(),
        BUILTIN_COLLECTION_COUNT
    );
    let mut input = json!({"type":"FeatureCollection","features":geographic_content()["items"]});
    input["features"][0]["id"] = json!(123);
    input["features"][2]["id"] = json!("node/park:part-a");
    input["features"][1].as_object_mut().unwrap().remove("id");
    let (status, c) = request(&app, "POST", "/collections/import", Some(input)).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(c["items"][0]["id"], "123");
    assert_eq!(c["items"][2]["id"], "node/park:part-a");
    assert!(c["items"][1]["id"].as_str().unwrap().len() > 10);
}

#[tokio::test]
async fn legacy_shape_sessions_keep_their_handler_and_follow_stable_task_identity() {
    let (state, app) = setup().await;
    use revistide_server::tasks::{self, AnswerStyle, Task};
    let legacy = Task {
        id: "world:river-nil".into(),
        collection_id: "countries".into(),
        local_id: "river-nil".into(),
        kind: "map".into(),
        version: 1,
        payload: json!({"id":"river-nil","question":"Wo fließt Nil?","map_id":"world-river","answer_feature_id":"river-nil"}),
    };
    let q = tasks::generate(&legacy, &[], AnswerStyle::default()).unwrap();
    let snapshot = json!({"id":"legacy-river","mode":"quiz","region":"Welt","cursor":0,"completed":false,"questions":[q]});
    sqlx::query("INSERT INTO sessions(id,created_at,state) VALUES('legacy-river',0,?)")
        .bind(snapshot.to_string())
        .execute(&state.db)
        .await
        .unwrap();
    let (_, active) = request(&app, "GET", "/sessions/active", None).await;
    assert_eq!(active["questions"][0]["task_type"], "map");
    request(&app, "DELETE", "/collections/geo-river", None).await;
    assert!(
        request(&app, "GET", "/sessions/active", None)
            .await
            .1
            .is_null()
    );
    request(&app, "POST", "/collections/geo-river/unarchive", None).await;
    sqlx::query("UPDATE sessions SET completed=0 WHERE id='legacy-river'")
        .execute(&state.db)
        .await
        .unwrap();
    let (_, mut doc) = request(&app, "GET", "/collections/geo-river/export", None).await;
    doc["items"][0]["properties"]["description"] = json!("Ein zusätzlicher Hinweis.");
    request(&app, "PUT", "/collections/geo-river", Some(doc)).await;
    let (status, answered) = request(
        &app,
        "POST",
        "/sessions/legacy-river/answers",
        Some(json!({"question_id":q.id,"selected":"river-nil"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answered}");
    assert_eq!(answered["questions"][0]["response"]["correct"], true);
}

#[tokio::test]
async fn configurable_quiz_lengths_and_limits() {
    let (_, app) = setup().await;
    for id in ["countries", "pack-usa", "geo-river"] {
        for count in [1, 5, 10, 20, 50] {
            let (status, round) = request(
                &app,
                "POST",
                "/sessions",
                Some(json!({"mode":"quiz","collection_id":id,"question_count":count})),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{id} {round}");
            let n = round["questions"].as_array().unwrap().len();
            if id == "geo-river" {
                assert!(n > 0 && n <= count);
            } else {
                assert_eq!(n, count);
            }
        }
    }
    let id = create(&app).await;
    for count in [0, 101] {
        for all in [true, false] {
            assert_eq!(request(&app,"POST","/sessions",Some(json!({"mode":"quiz","collection_id":id,"all_collections":all,"question_count":count}))).await.0, StatusCode::BAD_REQUEST);
        }
    }
    for count in [1, 50] {
        let (_, round) = request(
            &app,
            "POST",
            "/sessions",
            Some(json!({"mode":"quiz","collection_id":id,"question_count":count})),
        )
        .await;
        assert_eq!(round["questions"].as_array().unwrap().len(), count.min(3));
    }
}

#[tokio::test]
async fn mixed_quiz_covers_ready_sources_and_preserves_task_identity() {
    let (state, app) = setup().await;
    let mut list = content();
    list["items"].as_array_mut().unwrap().truncate(1);
    let (status, skipped) = request(&app, "POST", "/collections", Some(list.clone())).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(skipped["quiz_ready"], false);
    list["answer_style"] = json!("typed");
    let (_, typed) = request(&app, "POST", "/collections/import", Some(list)).await;
    for _ in 0..3 {
        create(&app).await;
    }
    let (_, catalog) = request(&app, "GET", "/collections", None).await;
    let ready: std::collections::HashSet<_> = catalog
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["quiz_ready"] == true)
        .map(|c| c["id"].as_str().unwrap())
        .collect();
    assert!(ready.len() > 10);
    for count in [1, 25] {
        let (status, round) = request(
            &app,
            "POST",
            "/sessions",
            Some(json!({"mode":"quiz","all_collections":true,"question_count":count})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{round}");
        let questions = round["questions"].as_array().unwrap();
        assert_eq!(questions.len(), count.max(ready.len()));
        assert_eq!(
            questions
                .iter()
                .map(|q| q["collection_id"].as_str().unwrap())
                .collect::<std::collections::HashSet<_>>(),
            ready
        );
        assert!(
            questions
                .iter()
                .any(|q| q["collection_id"] == typed["id"] && q["answer_style"] == "typed")
        );
        assert_eq!(
            request(&app, "GET", "/sessions/active", None).await.1,
            round
        );
        if count == 1 {
            continue;
        }
        let sid = round["id"].as_str().unwrap();
        let raw: String = sqlx::query_scalar("SELECT state FROM sessions WHERE id=?")
            .bind(sid)
            .fetch_one(&state.db)
            .await
            .unwrap();
        let stored: Value = serde_json::from_str(&raw).unwrap();
        let mut ids = std::collections::HashSet::new();
        for (i, q) in questions.iter().enumerate() {
            let saved = &stored["questions"][i];
            assert!(ids.insert(saved["task"]["id"].as_str().unwrap()));
            let (status, answered) = request(
                &app,
                "POST",
                &format!("/sessions/{sid}/answers"),
                Some(json!({"question_id":q["id"],"selected":saved["expected"]})),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{answered}");
            assert_eq!(answered["questions"][i]["response"]["correct"], true);
            let (_, next) = request(
                &app,
                "POST",
                &format!("/sessions/{sid}/next"),
                Some(json!({"question_id":q["id"]})),
            )
            .await;
            assert_eq!(next["completed"], i + 1 == questions.len());
        }
    }
}
