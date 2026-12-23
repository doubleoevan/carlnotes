//! Runs the Security rules on values that code makes from constants and on values that only look like one.

use source_reader::read_request::InspectionKind;

use crate::support::{assert_checks, to_library};

/// Declares what each function of these tests takes.
const FUNCTION_PARAMETERS: &str = "pool: &sqlx::PgPool, name: &str";

/// Checks what the Security rules see in statements.
fn assert_statement_checks(statements: &str, expected_checks: &[&str]) {
    assert_checks(
        InspectionKind::Security,
        &to_library(FUNCTION_PARAMETERS, statements),
        expected_checks,
    );
}

#[test]
fn leaves_a_value_that_code_makes_from_constants() {
    for statements in [
        // a choice from a list in the source
        "let column = match name { \"id\" => \"id\", \"late\" => { \"state\" } _ => return }; \
         let mut text = String::from(\"select * from parcels order by \"); text.push_str(column); \
         sqlx::query(&text).fetch_one(pool).await;",
        "let shell = if cfg!(windows) { \"cmd\" } else if cfg!(unix) { \"sh\" } else { panic!(\"no shell\") }; \
         std::process::Command::new(shell).status();",
        // a path and an address of constant parts
        "let folder = std::path::Path::new(env!(\"CARGO_MANIFEST_DIR\")); \
         std::fs::read(folder.join(\"parcels\").with_extension(\"toml\"));",
        "reqwest::get(url::Url::parse(\"https://example.com/parcels\").unwrap()).await;",
        // a text that takes only constants
        "sqlx::query(&format!(\"select {COLUMNS} from parcels where id = $1\")).fetch_one(pool).await;",
        "sqlx::query(&format!(\"select {} from {:?} limit {}\", COLUMNS, \"parcels\", 10)).fetch_one(pool).await;",
        "axum::response::Html(format!(\"<style>p {{{{ color: red }}}}</style>\"));",
        "reqwest::get(format!(\"{}/parcels/{}\", config::API_URL, env!(\"CARGO_PKG_VERSION\"))).await;",
        "reqwest::get(format!(\"{host}/{}/{}\", -1, /* a page */ &PAGE, host = ADDRESS)).await;",
        "sqlx::query(&\"select id from TABLE\".replace(\"TABLE\", Self::TABLE)).fetch_one(pool).await;",
        // a list of constants
        "std::process::Command::new(\"sh\").args(vec![\"-c\", \"ls\"]).status();",
    ] {
        assert_statement_checks(statements, &[]);
    }
}

#[test]
fn finds_a_value_with_one_changing_part() {
    for (statements, expected_check) in [
        (
            "let path = if name.is_empty() { \"parcels.toml\" } else { name }; std::fs::read(path);",
            "fileSystemPath:2 Rust std::fs::read",
        ),
        (
            "std::fs::read(std::path::Path::new(\"/data\").join(name));",
            "fileSystemPath:2 Rust std::fs::read",
        ),
        (
            "let address = match name { \"\" => \"https://example.com\".to_string(), _ => format!(\"https://{name}\") }; \
             reqwest::get(address).await;",
            "requestUrl:2 Rust reqwest::get",
        ),
        (
            "reqwest::get(format!(\"{}/{}\", config::API_URL, request.path)).await;",
            "requestUrl:2 Rust reqwest::get",
        ),
        (
            "reqwest::get(format!(\"{ADDRESS}/{page}\", page = name)).await;",
            "requestUrl:2 Rust reqwest::get",
        ),
        (
            "std::process::Command::new(\"sh\").args(vec![\"-c\", name]).status();",
            "shellCommand:2 Rust args",
        ),
        // the value behind a lock changes, although its name is in capitals
        (
            "reqwest::get(LAST_ADDRESS.lock().unwrap().clone()).await;",
            "requestUrl:2 Rust reqwest::get",
        ),
        // a query that takes a value beside a constant, in one of two branches or in a template
        (
            "sqlx::query(&format!(\"select {COLUMNS} from {name}\")).fetch_one(pool).await;",
            "rawQuery:2 Rust sqlx::query",
        ),
        (
            "sqlx::query(&format!(\"select {} from {}\", COLUMNS, name)).fetch_one(pool).await;",
            "rawQuery:2 Rust sqlx::query",
        ),
        (
            "let text = if name.is_empty() { String::from(\"select 1\") } else { format!(\"select '{name}'\") }; \
             sqlx::query(&text).fetch_one(pool).await;",
            "rawQuery:2 Rust sqlx::query",
        ),
        (
            "sqlx::query(&TEMPLATE.replace(\"{table}\", name)).fetch_one(pool).await;",
            "rawQuery:2 Rust sqlx::query",
        ),
    ] {
        assert_statement_checks(statements, &[expected_check]);
    }
}
