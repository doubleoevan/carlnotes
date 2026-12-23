//! The connection pool that every query runs on.

use sqlx::postgres::PgPoolOptions;

/// The pool of Postgres connections.
pub type Pool = sqlx::PgPool;

/// The error of a failed query.
pub type StoreError = sqlx::Error;

/// The most connections that one process opens.
const MAX_CONNECTIONS: u32 = 10;

/// Opens the pool on the database that the address names.
pub async fn connect(database_url: &str) -> Result<Pool, StoreError> {
    PgPoolOptions::new()
        .max_connections(MAX_CONNECTIONS)
        .connect(database_url)
        .await
}
