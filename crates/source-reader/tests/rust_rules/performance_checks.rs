//! Runs each Rust Performance rule on code that the rule has to find and on code that the rule has to leave.

use source_reader::read_request::InspectionKind;

use crate::support::{CHECKS_MANIFEST, assert_checks, assert_no_checks, read_library};

#[test]
fn finds_blocking_work_in_an_async_function() {
    let file_text = "pub async fn handler() {\n    let text = std::fs::read_to_string(\"config.toml\");\n}\n";
    assert_checks(
        InspectionKind::Performance,
        file_text,
        &["blockingRequest:2 Rust std::fs::read_to_string"],
    );
    let request_text = "pub async fn handler(address: &str) {\n    \
                        let reply = reqwest::blocking::get(address);\n}\n";
    assert_checks(
        InspectionKind::Performance,
        request_text,
        &["blockingRequest:2 Rust reqwest::blocking::get"],
    );

    // a blocking client's request is sent by a method on a value that the client built
    let client_text = "pub async fn handler(address: &str) {\n    \
                       let client = reqwest::blocking::Client::new();\n    \
                       let reply = client.get(address).send();\n}\n";
    assert_checks(
        InspectionKind::Performance,
        client_text,
        &["blockingRequest:3 Rust send"],
    );
}

#[test]
fn leaves_work_that_does_not_block_the_async_function() {
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "pub async fn handler() {\n    let text = tokio::fs::read_to_string(\"config.toml\").await;\n}\n",
            "pub async fn handler() {\n    \
             let text = tokio::task::spawn_blocking(|| std::fs::read_to_string(\"config.toml\")).await;\n}\n",
            // a function that is not async may block
            "pub fn handler() {\n    let text = std::fs::read_to_string(\"config.toml\");\n}\n",
            // a thread of its own and a nested function are no async code
            "pub async fn handler() {\n    \
             std::thread::spawn(|| std::fs::read_to_string(\"config.toml\"));\n}\n",
            "pub async fn handler() {\n    fn load() {\n        std::fs::read_to_string(\"config.toml\");\n    }\n}\n",
        ],
    );
}

#[test]
fn finds_a_fan_out_with_no_proven_limit() {
    let join_text = "pub async fn fan(ids: Vec<i64>) {\n    \
                     let replies = futures::future::join_all(ids.iter().map(|id| fetch(*id))).await;\n}\n";
    assert_checks(
        InspectionKind::Performance,
        join_text,
        &["unboundedRead:2 Rust futures::future::join_all"],
    );
    let spawn_text = "pub async fn fan(ids: Vec<i64>) {\n    for id in ids {\n        \
                      tokio::spawn(async move { fetch(id).await });\n    }\n}\n";
    assert_checks(
        InspectionKind::Performance,
        spawn_text,
        &["unboundedRead:3 Rust tokio::spawn"],
    );
}

#[test]
fn leaves_a_fan_out_with_a_limit() {
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "use futures::StreamExt;\npub async fn fan(ids: Vec<i64>) {\n    \
             let replies: Vec<i64> = futures::stream::iter(ids).map(fetch).buffer_unordered(8).collect().await;\n}\n",
            // one task that is not started for each item is no fan-out
            "pub async fn start() {\n    tokio::spawn(async move { run().await });\n}\n",
            // a permit of a field's semaphore
            "pub async fn fan(&self, ids: Vec<i64>) {\n    for id in ids {\n        \
             let permit = self.semaphore.acquire().await;\n        \
             tokio::spawn(async move { load(id).await; drop(permit) });\n    }\n}\n",
            "pub async fn fan(ids: Vec<i64>) {\n    let permits = tokio::sync::Semaphore::new(8);\n    \
             for id in ids {\n        tokio::spawn(async move { fetch(id).await });\n    }\n}\n",
        ],
    );
}

#[test]
fn finds_a_model_call_and_a_worker_by_their_crates() {
    let model_text = "use async_openai::Client;\n\
                      pub async fn ask(client: &Client<Config>, request: Request) {\n    \
                      let reply = client.chat().create(request).await;\n}\n";
    assert_checks(InspectionKind::Performance, model_text, &["modelCall:3 Rust create"]);
    let worker_text = "use apalis::prelude::*;\npub fn start() {\n    \
                       let worker = WorkerBuilder::new(\"parcels\");\n}\n";
    assert_checks(
        InspectionKind::Performance,
        worker_text,
        &["workerQueue:3 Rust apalis::prelude::WorkerBuilder::new"],
    );

    // a method of the same name on a value of another crate is neither
    let other_text = "use other_client::Client;\n\
                      pub async fn ask(client: &Client, request: Request) {\n    \
                      let reply = client.chat().create(request).await;\n}\n";
    assert_checks(InspectionKind::Performance, other_text, &[]);
}

#[test]
fn names_the_crate_of_a_bare_call_under_one_crate_glob_alone() {
    let glob_text = "use futures::future::*;\npub async fn fan(ids: Vec<i64>) {\n    \
                     let replies = join_all(ids.iter().map(fetch)).await;\n}\n";
    assert_checks(
        InspectionKind::Performance,
        glob_text,
        &["unboundedRead:3 Rust futures::future::join_all"],
    );

    // either of two crates can declare the name, so the call has no crate that a rule could match
    let two_globs_text = format!("use tokio::time::*;\n{glob_text}");
    assert_no_checks(InspectionKind::Performance, &[&two_globs_text]);
}

#[test]
fn finds_a_scheduled_job_and_a_queue_consumer_by_their_crates() {
    let job_text = "use tokio_cron_scheduler::Job;\npub fn schedule() {\n    \
                    let job = Job::new(\"0 0 * * * *\", run);\n}\n";
    assert_checks(
        InspectionKind::Performance,
        job_text,
        &["workerQueue:3 Rust tokio_cron_scheduler::Job::new"],
    );
    let consumer_text = "use lapin::Channel;\npub async fn consume(channel: &Channel) {\n    \
                         let consumer = channel.basic_consume(\"parcels\", \"worker\", options(), table()).await;\n}\n";
    assert_checks(
        InspectionKind::Performance,
        consumer_text,
        &["workerQueue:3 Rust basic_consume"],
    );
    let topic_text = "use rdkafka::consumer::StreamConsumer;\npub fn listen(consumer: &StreamConsumer) {\n    \
                      consumer.subscribe(&[\"parcels\"]);\n}\n";
    assert_checks(
        InspectionKind::Performance,
        topic_text,
        &["workerQueue:3 Rust subscribe"],
    );

    // a method of the same name on a value of another crate starts no worker
    let other_text = "use other_client::Client;\npub fn listen(client: &Client) {\n    \
                      client.subscribe(&[\"parcels\"]);\n    client.basic_consume(\"parcels\");\n}\n";
    assert_checks(InspectionKind::Performance, other_text, &[]);
}

#[test]
fn gives_each_check_the_subject_of_its_rule() {
    let lib_text = "use async_openai::Client;\nuse apalis::prelude::*;\n\
                    pub async fn load(pool: &sqlx::PgPool, client: &Client<Config>, ids: Vec<i64>) {\n    \
                    for id in ids {\n        sqlx::query(\"select 1\").fetch_one(pool).await;\n    }\n    \
                    let rows = sqlx::query(\"select name from parcels\").fetch_all(pool).await;\n    \
                    let text = std::fs::read_to_string(\"parcels.txt\");\n    \
                    let replies = futures::future::join_all(rows.iter().map(fetch)).await;\n    \
                    let reply = client.chat().create(request()).await;\n    \
                    let worker = WorkerBuilder::new(\"parcels\");\n}\n";
    let batch_reading = read_library(InspectionKind::Performance, CHECKS_MANIFEST, lib_text);

    // a fan-out has the check name of a read with no limit and a subject of its own, as in the Python rules
    assert_eq!(
        batch_reading.list_check_subjects("src/lib.rs"),
        [
            "loopQuery databaseQueries",
            "unboundedRead databaseQueries",
            "blockingRequest hotPathIo",
            "unboundedRead concurrencyAndJobs",
            "modelCall aiCalls",
            "workerQueue capacityAndDeploys",
        ]
    );
}

#[test]
fn finds_a_post_to_a_model_provider_by_its_path() {
    let lib_text = "pub async fn ask(client: &reqwest::Client, body: String) {\n    \
                    client.post(\"https://api.anthropic.com/v1/messages\").body(body).send().await;\n    \
                    client.post(\"https://example.com/parcels\").body(String::new()).send().await;\n}\n";
    assert_checks(InspectionKind::Performance, lib_text, &["modelCall:2 Rust post"]);
}

#[test]
fn lists_the_lines_of_routes_jobs_and_queries() {
    let lib_text = "use apalis::prelude::*;

#[get(\"/parcels\")]
pub async fn list(pool: &sqlx::PgPool) {
    sqlx::query(\"select * from parcels\").fetch_all(pool).await;
}

pub fn start(router: axum::Router) {
    let router = router.route(\"/parcels/:id\", axum::routing::get(list));
    let worker = WorkerBuilder::new(\"parcels\");
}
";
    let batch_reading = read_library(InspectionKind::Performance, CHECKS_MANIFEST, lib_text);
    let source_file = batch_reading.source_file("src/lib.rs");
    assert_eq!(source_file.routes, [4, 9]);
    assert_eq!(source_file.queries, [5]);
    assert_eq!(source_file.jobs, [10]);
}
