use anyhow::{Context, bail};
use revistide_server::{AppState, api};
use std::{env, net::SocketAddr};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "revistide_server=info,tower_http=info".into()),
        )
        .init();
    let address: SocketAddr = env::var("REVISTIDE_LISTEN")
        .unwrap_or_else(|_| "127.0.0.1:3001".into())
        .parse()
        .context("REVISTIDE_LISTEN must be an IP:port")?;
    let token = env::var("REVISTIDE_API_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty());
    if token.is_none() && !address.ip().is_loopback() {
        bail!("REVISTIDE_API_TOKEN is required when listening outside localhost");
    }
    let origins = env::var("REVISTIDE_ALLOWED_ORIGINS")
        .unwrap_or_else(|_| "http://localhost:5173,http://127.0.0.1:5173".into())
        .split(',')
        .map(|s| s.trim().parse())
        .collect::<std::result::Result<Vec<_>, _>>()
        .context("invalid allowed origin")?;
    let state = AppState::open(
        &env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite://data/revistide.sqlite".into()),
        token,
    )
    .await?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!(%address, "Revistide backend ready");
    axum::serve(listener, api::router(state, origins))
        .with_graceful_shutdown(shutdown())
        .await?;
    Ok(())
}
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("SIGTERM handler");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = terminate.recv() => {} }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
