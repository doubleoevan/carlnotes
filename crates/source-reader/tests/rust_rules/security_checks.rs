//! Runs each Rust Security rule on an operation that takes a changing value and on one that takes a constant.

use source_reader::read_request::InspectionKind;

use crate::support::{assert_checks, assert_no_checks};

#[test]
fn finds_a_changing_value_in_a_security_operation() {
    let shell_text = "pub fn run(program: &str) {\n    std::process::Command::new(program).status();\n}\n";
    assert_checks(
        InspectionKind::Security,
        shell_text,
        &["shellCommand:2 Rust std::process::Command::new"],
    );
    let query_text = "pub async fn find(pool: &sqlx::PgPool, name: &str) {\n    \
                      let text = format!(\"select * from parcels where name = '{name}'\");\n    \
                      sqlx::query(&text).fetch_one(pool).await;\n}\n";
    assert_checks(InspectionKind::Security, query_text, &["rawQuery:3 Rust sqlx::query"]);
    let html_text = "pub fn page(name: String) -> axum::response::Html<String> {\n    \
                     axum::response::Html(format!(\"<p>{name}</p>\"))\n}\n";
    assert_checks(
        InspectionKind::Security,
        html_text,
        &["rawHtml:2 Rust axum::response::Html"],
    );

    // a path and an address that the caller chooses
    let path_text = "pub fn read(path: &str) {\n    std::fs::read_to_string(path);\n}\n";
    assert_checks(
        InspectionKind::Security,
        path_text,
        &["fileSystemPath:2 Rust std::fs::read_to_string"],
    );
    let address_text = "pub async fn fetch(address: &str) {\n    reqwest::get(address).await;\n}\n";
    assert_checks(
        InspectionKind::Security,
        address_text,
        &["requestUrl:2 Rust reqwest::get"],
    );
}

#[test]
fn finds_a_query_that_is_built_from_values_on_a_connection() {
    // a pooled connection has no type that the file shows. its name and the driver that the file names say enough
    let built_query = "    client.query(&format!(\"select * from parcels where name = '{name}'\"), &[]).await;\n}\n";
    let pooled_text = format!(
        "use deadpool_postgres::Pool;\npub async fn find(pool: &Pool, name: &str) {{\n    \
         let client = pool.get().await.unwrap();\n{built_query}"
    );
    assert_checks(InspectionKind::Security, &pooled_text, &["rawQuery:4 Rust query"]);

    // a query of each other library that takes its text on the connection
    for (connection_parameter, query_call, query_name) in [
        ("pool: &sqlx::PgPool", "pool.execute(text.as_str())", "execute"),
        (
            "conn: &mut diesel::PgConnection",
            "conn.batch_execute(&text)",
            "batch_execute",
        ),
        (
            "db: &sea_orm::DatabaseConnection",
            "db.execute_unprepared(&text)",
            "execute_unprepared",
        ),
        ("conn: &mut mysql_async::Conn", "conn.query_drop(text)", "query_drop"),
        (
            "session: &scylla::Session",
            "session.query_unpaged(text, ())",
            "query_unpaged",
        ),
    ] {
        let lib_text = format!(
            "pub fn remove({connection_parameter}, name: &str) {{\n    \
             let text = format!(\"delete from parcels where name = '{{name}}'\");\n    {query_call};\n}}\n"
        );
        assert_checks(
            InspectionKind::Security,
            &lib_text,
            &[&format!("rawQuery:3 Rust {query_name}")],
        );
    }

    // a file that names no driver, and a bound parameter
    assert_no_checks(
        InspectionKind::Security,
        &[
            &format!("pub async fn find(client: &Client, name: &str) {{\n{built_query}"),
            "use tokio_postgres::Client;\npub async fn find(client: &Client, name: &str) {\n    \
             client.query(\"select * from parcels where name = $1\", &[&name]).await;\n}\n",
        ],
    );
}

#[test]
fn leaves_a_constant_value_in_a_security_operation() {
    assert_no_checks(
        InspectionKind::Security,
        &[
            "pub fn run() {\n    std::process::Command::new(\"git\").arg(\"status\").status();\n}\n",
            // a bound parameter and a checked query macro keep the value out of the query's text
            "pub async fn find(pool: &sqlx::PgPool, name: &str) {\n    \
             sqlx::query(\"select * from parcels where name = $1\").bind(name).fetch_one(pool).await;\n}\n",
            "pub async fn find(pool: &sqlx::PgPool, name: &str) {\n    \
             sqlx::query!(\"select * from parcels where name = $1\", name).fetch_one(pool).await;\n}\n",
            "pub fn page() -> axum::response::Html<&'static str> {\n    axum::response::Html(\"<p>parcels</p>\")\n}\n",
            "const SETTINGS_PATH: &str = \"settings.toml\";\npub fn read() {\n    \
             std::fs::read_to_string(SETTINGS_PATH);\n}\n",
            "pub async fn fetch() {\n    reqwest::get(\"https://example.com/parcels\").await;\n}\n",
        ],
    );
}

#[test]
fn finds_dynamic_code_with_a_changing_value() {
    let script_text = "pub fn run(script: &str) {\n    let engine = rhai::Engine::new();\n    \
                       engine.eval::<i64>(script);\n}\n";
    assert_checks(InspectionKind::Security, script_text, &["dynamicCode:3 Rust eval"]);
    let library_text = "pub fn load(path: &str) {\n    unsafe { libloading::Library::new(path) };\n}\n";
    assert_checks(
        InspectionKind::Security,
        library_text,
        &["dynamicCode:2 Rust libloading::Library::new"],
    );

    // a closure of a call to a path takes a value of the type that the path names
    let python_text = "pub fn run(code: &str) {\n    pyo3::Python::with_gil(|py| {\n        \
                       py.run(code, None, None);\n    });\n}\n";
    assert_checks(InspectionKind::Security, python_text, &["dynamicCode:3 Rust run"]);

    // a script and a library path that the source holds are no dynamic code
    assert_no_checks(
        InspectionKind::Security,
        &[
            "pub fn run() {\n    let engine = rhai::Engine::new();\n    engine.eval::<i64>(\"40 + 2\");\n}\n",
            "pub fn load() {\n    unsafe { libloading::Library::new(\"libparcels.so\") };\n}\n",
        ],
    );
}
