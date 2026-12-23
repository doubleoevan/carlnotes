//! Checks what test code inside a production file supplies to each inspection kind.

use source_reader::read_request::InspectionKind;

use crate::support::{read_files, to_manifest};

/// Holds a manifest that declares the crates of the test sources.
const PACKAGE_MANIFEST: &str = to_manifest!("parcels", "[dependencies]\nsqlx = \"0.8\"\ntokio = \"1\"\n");

/// Holds a library file whose test module queries in a loop and imports a helper.
const TEST_MODULE: &str = "use sqlx::PgPool;

pub async fn list(pool: &PgPool) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures::seed;

    #[tokio::test]
    async fn loads_each_row(pool: PgPool) {
        for id in [1, 2] {
            sqlx::query(\"select 1\").fetch_one(&pool).await;
            seed(id);
        }
    }
}
";

/// Holds a library file whose test function and benchmark sit outside any test module and query in a loop.
const TEST_FUNCTIONS: &str = "use sqlx::PgPool;

pub async fn list(pool: &PgPool) {}

#[tokio::test]
async fn loads_each_row(pool: PgPool) {
    for id in [1, 2] {
        sqlx::query(\"select 1\").fetch_one(&pool).await;
    }
}

#[bench]
fn measures_each_row(pool: PgPool) {
    for id in [1, 2] {
        sqlx::query(\"select 1\").fetch_one(&pool);
    }
}
";

/// Lists a library whose `src/store.rs` holds the given text beside a fixtures file.
fn to_selected_files(store_text: &str) -> [(&str, &str); 4] {
    [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod store;\nmod fixtures;\n"),
        ("src/store.rs", store_text),
        ("src/fixtures.rs", "pub fn seed(id: i64) {}\n"),
    ]
}

#[test]
fn takes_nothing_from_a_test_module_in_a_performance_read() {
    let batch_reading = read_files(InspectionKind::Performance, &to_selected_files(TEST_MODULE));
    assert!(batch_reading.list_checks("src/store.rs").is_empty());
    assert!(batch_reading.list_imports("src/store.rs").is_empty());
    assert!(batch_reading.list_calls("src/store.rs").is_empty());

    // the test function is still listed with its lines
    let store_symbols = batch_reading.list_symbols("src/store.rs");
    assert!(
        store_symbols.contains(&"Function loads_each_row 10-16".to_owned()),
        "{store_symbols:?}"
    );
}

#[test]
fn takes_nothing_from_a_test_function_outside_a_test_module_in_a_performance_read() {
    let batch_reading = read_files(InspectionKind::Performance, &to_selected_files(TEST_FUNCTIONS));
    assert!(batch_reading.list_checks("src/store.rs").is_empty());

    // the test function and the benchmark are still listed with their lines
    let store_symbols = batch_reading.list_symbols("src/store.rs");
    assert!(
        store_symbols.contains(&"Function loads_each_row 5-10".to_owned()),
        "{store_symbols:?}"
    );
    assert!(
        store_symbols.contains(&"Function measures_each_row 12-17".to_owned()),
        "{store_symbols:?}"
    );

    // the same functions with no test attribute are production code
    let production_text = TEST_FUNCTIONS.replace("#[tokio::test]\n", "").replace("#[bench]\n", "");
    let production_batch_reading = read_files(InspectionKind::Performance, &to_selected_files(&production_text));
    assert_eq!(
        production_batch_reading.list_checks("src/store.rs"),
        ["loopQuery:7 Rust fetch_one", "loopQuery:13 Rust fetch_one"]
    );
}

#[test]
fn reads_a_test_module_in_a_quality_read() {
    let test_lines = "            seed(id);\n".repeat(90);
    let store_text = TEST_MODULE.replace("            seed(id);\n", &test_lines);
    let batch_reading = read_files(InspectionKind::Quality, &to_selected_files(&store_text));
    assert_eq!(
        batch_reading.list_checks("src/store.rs"),
        ["functionStructure:11 ItemFn"]
    );
    assert_eq!(batch_reading.list_imports("src/store.rs"), ["src/fixtures.rs"]);
}

/// Lists a store whose fixtures module only tests declare, and the module that the fixtures declare.
const TEST_MODULE_FILES: [(&str, &str); 6] = [
    ("Cargo.toml", PACKAGE_MANIFEST),
    ("src/lib.rs", "mod store;\nmod helpers;\n"),
    ("src/helpers.rs", "pub fn seed(id: i64) {}\n"),
    ("src/store.rs", "#[cfg(test)]\nmod fixtures;\npub fn list() {}\n"),
    (
        "src/store/fixtures.rs",
        "mod rows;\nuse crate::helpers::seed;\npub async fn fill(pool: &sqlx::PgPool) {\n    for id in [1, 2] {\n        \
         sqlx::query(\"select 1\").fetch_one(pool).await;\n        seed(id);\n    }\n}\n",
    ),
    (
        "src/store/fixtures/rows.rs",
        "pub async fn count(pool: &sqlx::PgPool) {\n    for id in [1, 2] {\n        \
         sqlx::query(\"select 1\").fetch_one(pool).await;\n    }\n}\n",
    ),
];

#[test]
fn takes_nothing_from_a_module_file_that_only_tests_declare() {
    let batch_reading = read_files(InspectionKind::Performance, &TEST_MODULE_FILES);
    for test_path in ["src/store/fixtures.rs", "src/store/fixtures/rows.rs"] {
        assert!(batch_reading.list_checks(test_path).is_empty(), "{test_path}");
        assert!(batch_reading.list_imports(test_path).is_empty(), "{test_path}");
        assert!(batch_reading.list_calls(test_path).is_empty(), "{test_path}");
        assert!(batch_reading.list_package_names(test_path).is_empty(), "{test_path}");

        // the lines that the text patterns find go too
        assert!(batch_reading.source_file(test_path).queries.is_empty(), "{test_path}");
    }

    // the declarations stay
    assert_eq!(
        batch_reading.list_symbols("src/store/fixtures.rs"),
        ["Function fill 3-8 exported"]
    );
    assert_eq!(
        batch_reading.list_symbols("src/store/fixtures/rows.rs"),
        ["Function count 1-5 exported"]
    );
}

#[test]
fn reads_a_module_file_that_only_tests_declare_in_a_quality_read() {
    let batch_reading = read_files(InspectionKind::Quality, &TEST_MODULE_FILES);
    let fixtures_imports = ["src/helpers.rs", "src/store/fixtures/rows.rs"];
    assert_eq!(batch_reading.list_imports("src/store/fixtures.rs"), fixtures_imports);
    assert_eq!(
        batch_reading.list_calls("src/store/fixtures.rs"),
        ["seed src/helpers.rs:6"]
    );
    assert_eq!(batch_reading.list_package_names("src/store/fixtures.rs"), ["sqlx"]);
}

#[test]
fn reads_a_condition_that_includes_tests_as_production_code() {
    let store_text = "#[cfg(any(test, feature = \"testing\"))]
pub mod helpers {
    pub async fn fill(pool: &sqlx::PgPool) {
        for id in [1, 2] {
            sqlx::query(\"select 1\").fetch_one(pool).await;
        }
    }
}
";
    let batch_reading = read_files(InspectionKind::Performance, &to_selected_files(store_text));
    assert_eq!(
        batch_reading.list_checks("src/store.rs"),
        ["loopQuery:5 Rust fetch_one"]
    );
}

#[test]
fn reads_a_whole_file_that_tests_alone_compile_as_test_code() {
    let store_text = "#![cfg(test)]\nuse crate::fixtures::seed;\npub async fn fill(pool: &sqlx::PgPool) {\n    \
                      for id in [1, 2] {\n        sqlx::query(\"select 1\").fetch_one(pool).await;\n    }\n}\n";
    let batch_reading = read_files(InspectionKind::Performance, &to_selected_files(store_text));
    assert!(batch_reading.list_checks("src/store.rs").is_empty());
    assert!(batch_reading.list_imports("src/store.rs").is_empty());
}
