pub mod api;
pub mod covers;
pub mod geography;
pub mod locations;
pub mod maps;
pub mod packages;
pub mod review;
pub mod tasks;
pub mod world;

use anyhow::Context;
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use std::{
    path::Path,
    str::FromStr,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub token: Option<String>,
    pub writes: Arc<Mutex<()>>,
    pub clock: Arc<dyn Fn() -> i64 + Send + Sync>,
}
impl AppState {
    pub async fn open(database: &str, token: Option<String>) -> anyhow::Result<Self> {
        crate::maps::validate_registry().map_err(anyhow::Error::msg)?;
        let options = SqliteConnectOptions::from_str(database)?
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(10));
        let path = options.get_filename();
        if path != Path::new(":memory:")
            && let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty())
        {
            std::fs::create_dir_all(parent).context("create database directory")?;
        }
        let db = SqlitePoolOptions::new()
            .max_connections(if database.contains(":memory:") { 1 } else { 5 })
            .connect_with(options)
            .await?;
        sqlx::migrate!("./migrations").run(&db).await?;
        let state = Self {
            db,
            token,
            writes: Arc::new(Mutex::new(())),
            clock: Arc::new(|| {
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .expect("clock after epoch")
                    .as_millis() as i64
            }),
        };
        api::seed(&state).await?;
        Ok(state)
    }
}
