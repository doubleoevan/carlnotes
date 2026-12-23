//! Runs the Rust rules of database queries on code that each rule has to find and on code that it has to leave.

use source_reader::read_request::InspectionKind;

use crate::support::{CHECKS_MANIFEST, assert_checks, assert_no_checks, list_library_checks, read_library};

#[test]
fn finds_a_query_in_a_loop() {
    let sqlx_text = "pub async fn load(pool: &sqlx::PgPool, ids: Vec<i64>) {
    for id in ids {
        let row = sqlx::query(\"select name from parcels where id = $1\")
            .bind(id)
            .fetch_one(pool)
            .await;
    }
}
";
    assert_checks(InspectionKind::Performance, sqlx_text, &["loopQuery:5 Rust fetch_one"]);

    // a trait method on a value with no binding counts if the file names the crate and the call passes a connection
    let diesel_text = "use diesel::prelude::*;
pub fn load(conn: &mut PgConnection, ids: Vec<i64>) {
    for id in ids {
        let row = parcels::table.find(id).first::<Parcel>(conn);
    }
}
";
    assert_checks(InspectionKind::Performance, diesel_text, &["loopQuery:4 Rust first"]);
    let sea_orm_text = "use sea_orm::{DatabaseConnection, EntityTrait};
pub async fn load(db: &DatabaseConnection, ids: Vec<i32>) {
    for id in ids {
        let row = parcel::Entity::find_by_id(id).one(db).await;
    }
}
";
    assert_checks(InspectionKind::Performance, sea_orm_text, &["loopQuery:4 Rust one"]);
}

#[test]
fn finds_a_query_in_a_loop_of_any_kind() {
    let while_text = "pub async fn drain(pool: &sqlx::PgPool, mut ids: Vec<i64>) {
    while let Some(id) = ids.pop() {
        sqlx::query(\"delete from parcels where id = $1\").bind(id).execute(pool).await;
    }
}
";
    assert_checks(InspectionKind::Performance, while_text, &["loopQuery:3 Rust execute"]);

    // a closure that an iterator runs for each item is a loop
    let closure_text = "pub fn drain(conn: &mut diesel::PgConnection, ids: Vec<i64>) {
    ids.iter().for_each(|id| {
        diesel::sql_query(\"delete from parcels\").execute(conn);
    });
}
";
    assert_checks(InspectionKind::Performance, closure_text, &["loopQuery:3 Rust execute"]);
}

#[test]
fn leaves_a_query_outside_a_loop() {
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "pub async fn load(pool: &sqlx::PgPool, id: i64) {\n    \
             sqlx::query(\"select 1 from parcels where id = $1\").bind(id).fetch_one(pool).await;\n}\n",
            "use diesel::prelude::*;\npub fn load(conn: &mut PgConnection, id: i64) {\n    \
             parcels::table.find(id).first::<Parcel>(conn);\n}\n",
            // a method of the same name on a value of another type is no query
            "pub fn load(ids: Vec<i64>, rows: Vec<Vec<i64>>) {\n    for id in ids {\n        rows.first();\n    }\n}\n",
        ],
    );
}

#[test]
fn finds_a_read_with_no_row_limit() {
    let sqlx_text = "pub async fn list(pool: &sqlx::PgPool) {\n    \
                     let rows = sqlx::query(\"select * from parcels\").fetch_all(pool).await;\n}\n";
    assert_checks(
        InspectionKind::Performance,
        sqlx_text,
        &["unboundedRead:2 Rust fetch_all"],
    );
    let diesel_text = "use diesel::prelude::*;\npub fn list(conn: &mut PgConnection) {\n    \
                       let rows = parcels::table.load::<Parcel>(conn);\n}\n";
    assert_checks(InspectionKind::Performance, diesel_text, &["unboundedRead:3 Rust load"]);
    let sea_orm_text = "use sea_orm::{DatabaseConnection, EntityTrait};\n\
                        pub async fn list(db: &DatabaseConnection) {\n    \
                        let rows = parcel::Entity::find().all(db).await;\n}\n";
    assert_checks(InspectionKind::Performance, sea_orm_text, &["unboundedRead:3 Rust all"]);
}

#[test]
fn leaves_a_limited_read_and_a_single_row_read() {
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "pub async fn list(pool: &sqlx::PgPool) {\n    \
             sqlx::query(\"select * from parcels limit 50\").fetch_all(pool).await;\n}\n",
            "pub async fn find(pool: &sqlx::PgPool) {\n    \
             sqlx::query(\"select * from parcels\").fetch_one(pool).await;\n}\n",
            "use diesel::prelude::*;\npub fn list(conn: &mut PgConnection) {\n    \
             parcels::table.limit(20).load::<Parcel>(conn);\n}\n",
            "use sea_orm::{DatabaseConnection, EntityTrait, QuerySelect};\n\
             pub async fn list(db: &DatabaseConnection) {\n    parcel::Entity::find().limit(10).all(db).await;\n}\n",
            "use sea_orm::{DatabaseConnection, EntityTrait, PaginatorTrait};\n\
             pub async fn list(db: &DatabaseConnection) {\n    parcel::Entity::find().paginate(db, 50);\n}\n",
        ],
    );
}

#[test]
fn reads_the_sql_text_of_a_query_macro() {
    let unlimited_text = "pub async fn list(pool: sqlx::PgPool) {\n    \
                          sqlx::query_as!(Parcel, \"SELECT * FROM parcels\").fetch_all(&pool).await;\n}\n";
    assert_checks(
        InspectionKind::Performance,
        unlimited_text,
        &["unboundedRead:2 Rust fetch_all"],
    );
    let limited_text = "pub async fn list(pool: sqlx::PgPool, count: i64) {\n    \
                        sqlx::query_as!(Parcel, \"SELECT * FROM parcels LIMIT $1\", count).fetch_all(&pool).await;\n}\n";
    assert_checks(InspectionKind::Performance, limited_text, &[]);
}

#[test]
fn finds_a_query_macro_in_a_loop() {
    let lib_text = "pub async fn load(pool: sqlx::PgPool, ids: Vec<i64>) {\n    for id in ids {\n        \
                    sqlx::query!(\"select name from parcels where id = $1\", id).fetch_one(&pool).await;\n    }\n}\n";
    assert_checks(InspectionKind::Performance, lib_text, &["loopQuery:3 Rust fetch_one"]);
}

#[test]
fn finds_a_driver_query_in_a_loop() {
    // a value of the driver's own type
    let postgres_text = "use tokio_postgres::Client;
pub async fn load(client: &Client, ids: &[i64]) {
    for id in ids {
        client.query_one(\"select name from parcels where id = $1\", &[id]).await;
    }
}
";
    assert_checks(
        InspectionKind::Performance,
        postgres_text,
        &["loopQuery:4 Rust query_one"],
    );

    // a connection of unknown type counts by its name if the file names the driver
    let pooled_text = "use deadpool_postgres::Pool;
pub async fn mark(pool: &Pool, ids: &[i64]) {
    let client = pool.get().await.unwrap();
    for id in ids {
        client.execute(\"update parcels set seen = true where id = $1\", &[id]).await;
    }
}
";
    assert_checks(InspectionKind::Performance, pooled_text, &["loopQuery:5 Rust execute"]);
    let transaction_text = "pub async fn mark(pool: &sqlx::PgPool, ids: &[i64]) {
    let mut tx = pool.begin().await.unwrap();
    for id in ids {
        tx.execute(sqlx::query(\"delete from parcels where id = $1\").bind(id)).await;
    }
}
";
    assert_checks(
        InspectionKind::Performance,
        transaction_text,
        &["loopQuery:4 Rust execute"],
    );
}

#[test]
fn finds_a_query_in_a_loop_for_each_driver() {
    for (connection_parameter, query_call, query_name) in [
        (
            "connection: &rusqlite::Connection",
            "connection.query_row(\"select 1\", [id], read)",
            "query_row",
        ),
        (
            "conn: &mut mysql_async::Conn",
            "conn.exec_drop(\"delete from parcels where id = ?\", (id,))",
            "exec_drop",
        ),
        (
            "session: &scylla::Session",
            "session.query_unpaged(\"select name from parcels where id = ?\", (id,))",
            "query_unpaged",
        ),
        (
            "parcels: &mongodb::Collection<Parcel>",
            "parcels.find_one(filter(id))",
            "find_one",
        ),
        (
            "db: &sea_orm::DatabaseConnection",
            "db.query_one(statement(id))",
            "query_one",
        ),
    ] {
        let lib_text = format!(
            "pub fn load({connection_parameter}, ids: &[i64]) {{\n    for id in ids {{\n        {query_call};\n    }}\n}}\n"
        );
        let batch_reading = read_library(InspectionKind::Performance, CHECKS_MANIFEST, &lib_text);
        let library_checks = batch_reading.list_checks("src/lib.rs");
        assert!(
            library_checks.contains(&format!("loopQuery:3 Rust {query_name}")),
            "{lib_text}{library_checks:?}"
        );
    }
}

#[test]
fn finds_a_query_beside_a_glob_import_of_another_crate() {
    // the entity can come from either glob, so the other crate's glob does not rule the query out
    let lib_text = "use tokio::prelude::*;
use sea_orm::{DatabaseConnection, EntityTrait};
pub async fn list(db: &DatabaseConnection) {
    Parcel::find().all(db).await;
}
";
    assert_checks(InspectionKind::Performance, lib_text, &["unboundedRead:4 Rust all"]);
}

#[test]
fn reads_a_connection_by_the_last_word_of_its_name() {
    // insert one row for each model, with the value given as the call's only argument
    let read_insert_loop = |insert_argument: &str| {
        let lib_text = format!(
            "use sea_orm::ActiveModelTrait;\npub async fn save(&self, models: Vec<Model>) {{\n    \
             for model in models {{\n        model.insert({insert_argument}).await;\n    }}\n}}\n"
        );
        list_library_checks(InspectionKind::Performance, &lib_text)
    };

    // a name, a field, a method or a function that returns a connection, and what a pool or a lock holds
    for connection in [
        "db",
        "&mut *tx",
        "&self.db_pool",
        "&db.0",
        "self.db()",
        "ctx.db_conn().await?",
        "db.as_ref()",
        "&mut pool.get().await?",
        "&mut *conn.lock().unwrap()",
        "&crate::store::get_connection()",
    ] {
        assert_eq!(
            read_insert_loop(connection),
            ["loopQuery:4 Rust insert"],
            "{connection}"
        );
    }

    // a set or a map takes a value that is named after a connection and is none
    for other_value in [
        "client_id",
        "session_id",
        "db_name",
        "client",
        "client.id()",
        "&state.0",
        "|db| db.is_ready()",
    ] {
        assert!(read_insert_loop(other_value).is_empty(), "{other_value}");
    }
}

#[test]
fn leaves_what_is_no_query_of_a_driver() {
    assert_no_checks(
        InspectionKind::Performance,
        &[
            // SQLite writes many rows with one prepared statement or inside one transaction
            "use rusqlite::{Connection, params};\n\
             pub fn save(connection: &mut Connection, ids: &[i64]) {\n    \
             let tx = connection.transaction().unwrap();\n    \
             let mut statement = tx.prepare(\"insert into parcels (id) values (?1)\").unwrap();\n    \
             for id in ids {\n        statement.execute(params![id]).unwrap();\n    }\n}\n",
            // a client of another declared crate runs no query
            "use tokio_postgres::Row;\n\
             pub async fn send(client: &reqwest::Client, requests: Vec<reqwest::Request>) -> Vec<Row> {\n    \
             for request in requests {\n        client.execute(request).await;\n    }\n    Vec::new()\n}\n",
            // a file that names no driver says nothing about its connection
            "pub fn mark(db: &Db, ids: &[i64]) {\n    for id in ids {\n        db.execute(id);\n    }\n}\n",
        ],
    );
}

#[test]
fn finds_a_driver_read_with_no_row_limit() {
    let query_text = "use tokio_postgres::Client;\npub async fn list(client: &Client) {\n    \
                      let rows = client.query(\"select * from parcels\", &[]).await;\n}\n";
    assert_checks(InspectionKind::Performance, query_text, &["unboundedRead:3 Rust query"]);

    // the text of a prepared statement is the text that its connection prepared
    let statement_text = "use tokio_postgres::Client;\npub async fn list(client: &Client) {\n    \
                          let statement = client.prepare(\"select * from parcels\").await.unwrap();\n    \
                          let rows = client.query(&statement, &[]).await;\n}\n";
    assert_checks(
        InspectionKind::Performance,
        statement_text,
        &["unboundedRead:4 Rust query"],
    );
    let mapped_text = "pub fn list(connection: &rusqlite::Connection) {\n    \
                       let mut statement = connection.prepare(\"select id from parcels\").unwrap();\n    \
                       let ids = statement.query_map([], read);\n}\n";
    assert_checks(
        InspectionKind::Performance,
        mapped_text,
        &["unboundedRead:3 Rust query_map"],
    );

    // a comment or a line break before the query changes nothing
    for query_start in ["-- every parcel\n", "/* every parcel */ ", "\\\n        "] {
        let commented_text = format!(
            "pub async fn list(pool: &sqlx::PgPool) {{\n    \
             sqlx::query(\"{query_start}select * from parcels\").fetch_all(pool).await;\n}}\n"
        );

        // the candidate's line moves with the line breaks, so compare its check alone
        let library_checks = list_library_checks(InspectionKind::Performance, &commented_text);
        assert_eq!(library_checks.len(), 1, "{commented_text}");
        assert!(library_checks[0].starts_with("unboundedRead:"), "{commented_text}");
    }

    // the address that a connection was opened with is no query
    let connected_text = "use postgres::{Client, NoTls};\npub fn list() {\n    \
                          let mut client = Client::connect(\"postgres://localhost/parcels\", NoTls).unwrap();\n    \
                          let rows = client.query(\"select * from parcels\", &[]);\n}\n";
    assert_checks(
        InspectionKind::Performance,
        connected_text,
        &["unboundedRead:4 Rust query"],
    );
}

#[test]
fn leaves_a_driver_read_that_limits_its_rows() {
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "use tokio_postgres::Client;\npub async fn list(client: &Client) {\n    \
             client.query(\"select * from parcels limit 50\", &[]).await;\n}\n",
            "use tokio_postgres::Client;\npub async fn find(client: &Client) {\n    \
             client.query_opt(\"select * from parcels where id = 1\", &[]).await;\n}\n",
            // a worker claims one job a turn, and only the limit of its subquery says so
            "pub async fn work(pool: &sqlx::PgPool) {\n    loop {\n        sqlx::query(\"update jobs set state = 'started' \
             where id = (select id from jobs where state = 'queued' limit 1) returning id\")\
             .fetch_optional(pool).await;\n    }\n}\n",
            // a loop that reads one page a turn, with and without a comment before the query
            "use tokio_postgres::Client;\npub async fn drain(client: &Client) {\n    loop {\n        \
             client.query(\"select * from parcels order by id limit 100\", &[]).await;\n        \
             client.query(\"/* one page */ select * from parcels limit 100\", &[]).await;\n    }\n}\n",
            // a write and a text that is built at run time
            "use tokio_postgres::Client;\npub async fn run(client: &Client, text: &str) {\n    \
             client.query(\"insert into parcels (id) values (1) returning id\", &[]).await;\n    \
             client.query(text, &[]).await;\n}\n",
        ],
    );
}

#[test]
fn reads_a_long_named_query_for_a_limited_number_of_calls() {
    // write 50 calls that all name one query of about 4,000 bytes
    let query_text = format!(
        "select * from parcels where {} weight > 9",
        "weight > 0 and ".repeat(260)
    );
    let calls_text = "    sqlx::query(PARCELS).fetch_all(pool).await;\n".repeat(50);
    let lib_text =
        format!("const PARCELS: &str = \"{query_text}\";\npub async fn list(pool: &sqlx::PgPool) {{\n{calls_text}}}\n");

    // the names of a file give ten times the length of the file. the calls after that say nothing
    let library_checks = list_library_checks(InspectionKind::Performance, &lib_text);
    assert_eq!(library_checks.len(), 10 * lib_text.len() / query_text.len());
    assert!(library_checks.len() < 50);
}

#[test]
fn lists_every_query_as_a_signal() {
    // a query that no check holds for is still a query of its file
    let lib_text = "use diesel::prelude::*;
use rusqlite::Connection;
pub fn find(conn: &mut PgConnection, id: i64) {
    parcels::table.find(id).first::<Parcel>(conn);
    parcels::table.find(id).get_result::<Parcel>(conn);
}
pub fn count(connection: &Connection) {
    connection.query_row(\"select count(*) from parcels\", [], read);
}
";
    let batch_reading = read_library(InspectionKind::Performance, CHECKS_MANIFEST, lib_text);
    assert_eq!(batch_reading.list_checks("src/lib.rs"), [""; 0]);
    assert_eq!(batch_reading.source_file("src/lib.rs").queries, [4, 5, 8]);
}
