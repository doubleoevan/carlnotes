//! Runs the rules on `let mut` values that later code changes: a path or a text that grows and a query that gets a
//! limit.

use source_reader::read_request::InspectionKind;

use crate::support::{assert_checks, to_library};

/// Declares what each function of these tests takes.
const FUNCTION_PARAMETERS: &str = "pool: &sqlx::PgPool, connection: &rusqlite::Connection, name: &str";

/// Checks what a kind's rules see in statements.
fn assert_statement_checks(inspection_kind: InspectionKind, statements: &str, expected_checks: &[&str]) {
    assert_checks(
        inspection_kind,
        &to_library(FUNCTION_PARAMETERS, statements),
        expected_checks,
    );
}

#[test]
fn finds_a_value_that_later_code_changes() {
    for (statements, expected_check) in [
        (
            "let mut path = std::path::PathBuf::from(\"/data\"); path.push(name); std::fs::read(&path);",
            "fileSystemPath:2 Rust std::fs::read",
        ),
        (
            "let mut address = String::from(\"https://example.com/\"); address.push_str(name); \
             reqwest::get(&address).await;",
            "requestUrl:2 Rust reqwest::get",
        ),
        (
            "let mut page = \"<p>\".to_string(); page += name; axum::response::Html(page);",
            "rawHtml:2 Rust axum::response::Html",
        ),
        (
            "let mut line = String::from(\"convert \"); add_file(&mut line, name); \
             std::process::Command::new(\"sh\").arg(\"-c\").arg(&line).status();",
            "shellCommand:2 Rust arg",
        ),
    ] {
        assert_statement_checks(InspectionKind::Security, statements, &[expected_check]);
    }
}

#[test]
fn finds_a_query_that_statements_build() {
    let text_statement = "let mut text = String::from(\"select * from parcels where depot_id = 1\");";
    let query_statement = "sqlx::query(&text).fetch_one(pool).await;";
    for change_statement in [
        "text += name;",
        "text += &format!(\" and name = '{name}'\");",
        "text = format!(\"{text} and name = '{name}'\");",
        "text.insert_str(0, name);",
        "write!(text, \" and name = '{name}'\");",
        "writeln!(&mut text, \" and name = '{}'\", name);",
    ] {
        let statements = format!("{text_statement} {change_statement} {query_statement}");
        assert_statement_checks(InspectionKind::Security, &statements, &["rawQuery:2 Rust sqlx::query"]);
    }

    // a constant builds no query, and a field is another value than the variable of its name
    for change_statement in [
        "text += \" limit 10\";",
        "text.insert_str(0, \"explain \");",
        "write!(text, \" limit {} offset {FIRST_ROW}\", MAXIMUM_ROWS);",
        "writeln!(text);",
        "self.text += name;",
        "write!(self.text, \" and name = '{name}'\");",
    ] {
        let statements = format!("{text_statement} {change_statement} {query_statement}");
        assert_statement_checks(InspectionKind::Security, &statements, &[]);
    }
}

#[test]
fn finds_a_changing_text_that_a_query_builder_takes() {
    let builder_statement = "let mut builder = sqlx::QueryBuilder::new(\"select * from parcels order by \");";
    for (change_statement, expected_check) in [
        ("builder.push(name);", "rawQuery:2 Rust push"),
        ("builder.push(\"id, \").push(name);", "rawQuery:2 Rust push"),
        // a writer for a list adds to the same query
        (
            "let mut columns = builder.separated(\", \"); columns.push(name);",
            "rawQuery:2 Rust push",
        ),
        (
            "builder.separated(\", \").push_unseparated(name);",
            "rawQuery:2 Rust push_unseparated",
        ),
    ] {
        assert_statement_checks(
            InspectionKind::Security,
            &format!("{builder_statement} {change_statement}"),
            &[expected_check],
        );
    }

    // a bound value is no text of the query, and a list is no query builder
    for change_statement in [
        "builder.push(\"id limit \").push_bind(name);",
        "let mut rows = sqlx::query(\"select 1\").fetch_all(pool).await; rows.push(name);",
        "let mut pools = Vec::new(); pools.push(pool);",
    ] {
        let statements = format!("{builder_statement} {change_statement}");
        assert_statement_checks(InspectionKind::Security, &statements, &[]);
    }
}

#[test]
fn leaves_the_rows_of_a_query_that_grows() {
    for statements in [
        "let mut text = String::from(\"select * from parcels\"); text.push_str(\" limit 10\"); \
         sqlx::query(&text).fetch_all(pool).await;",
        "let mut text = format!(\"select * from {name}\"); add_page(&mut text); sqlx::query(&text).fetch_all(pool).await;",
        "let mut builder = sqlx::QueryBuilder::new(\"select * from parcels\"); builder.push(\" limit \").push_bind(10); \
         builder.build().fetch_all(pool).await;",
    ] {
        assert_statement_checks(InspectionKind::Performance, statements, &[]);
    }

    // a query and a prepared statement keep their text, although `let mut` holds both
    for (statements, expected_check) in [
        (
            "let mut query = sqlx::query(\"select * from parcels where id > $1\"); query = query.bind(name); \
             query.fetch_all(pool).await;",
            "unboundedRead:2 Rust fetch_all",
        ),
        (
            "let mut statement = connection.prepare(\"select * from parcels\").unwrap(); \
             statement.query_map([], to_parcel);",
            "unboundedRead:2 Rust query_map",
        ),
    ] {
        assert_statement_checks(InspectionKind::Performance, statements, &[expected_check]);
    }
}

#[test]
fn reads_the_limit_that_an_assignment_adds() {
    let function_start = "use diesel::prelude::*;\npub fn list(conn: &mut PgConnection, state: Option<String>) {\n    \
                 let mut query = parcels::table.into_boxed();\n    \
                 if let Some(state) = state {\n        query = query.filter(parcels::state.eq(state));\n    }\n";
    let function_end = "    query.load::<Parcel>(conn);\n}\n";
    assert_checks(
        InspectionKind::Performance,
        &format!("{function_start}{function_end}"),
        &["unboundedRead:7 Rust load"],
    );
    assert_checks(
        InspectionKind::Performance,
        &format!("{function_start}    query = query.limit(10);\n{function_end}"),
        &[],
    );

    // a query that is made from the limited one keeps the limit, and a new query under its name does not
    let limited_function_start = format!("{function_start}    query = query.limit(10);\n");
    for statement in [
        "query = query.filter(parcels::id.gt(1));",
        "query = Box::new(query.order(parcels::id));",
    ] {
        assert_checks(
            InspectionKind::Performance,
            &format!("{limited_function_start}    {statement}\n{function_end}"),
            &[],
        );
    }
    assert_checks(
        InspectionKind::Performance,
        &format!("{limited_function_start}    query = depots::table.into_boxed();\n{function_end}"),
        &["unboundedRead:9 Rust load"],
    );
}
