//! Finds a file's routes, jobs, queries, watched queues and controls that the repository map points at.

use std::collections::BTreeSet;

use regex::Regex;

use crate::content_hash::to_content_hash;
use crate::language::to_file_language;
use crate::read_result::{SharedControls, SourceFile};
use crate::rules::RuleError;
use crate::text_rules::text_patterns::TextPatterns;

/// Limits the bytes of a queue list. A file full of brackets stays cheap to read.
const MAXIMUM_QUEUE_LIST_BYTES: usize = 8192;

/// Holds the patterns of every signal.
pub struct MapSignals {
    /// Holds the patterns of a Go line.
    go_patterns: LinePatterns,
    /// Holds the patterns of a Rust line.
    rust_patterns: LinePatterns,
    /// Holds the patterns of a Java or Kotlin line.
    jvm_patterns: LinePatterns,
    /// Holds the patterns of a line in any other language.
    line_patterns: LinePatterns,
    /// Holds the patterns of a queue depth check.
    queue_patterns: QueuePatterns,
    /// Holds the patterns of a file that controls Performance.
    control_patterns: ControlPatterns,
}

/// Holds the patterns of the lines that start work.
struct LinePatterns {
    /// Finds a line that registers a route.
    route: Regex,
    /// Finds a line that schedules or starts a job.
    job: Regex,
    /// Finds a line that runs a query.
    query_call: Regex,
}

/// Holds the patterns of a queue depth check.
struct QueuePatterns {
    /// Finds code that reads a queue's depth.
    queue_depth: Regex,
    /// Finds the list of queues that a depth check watches.
    watched_queue_list: Regex,
    /// Finds a literal name in the list of watched queues.
    quoted_queue_name: Regex,
}

/// Holds the patterns of a settings file that controls a model call or a worker.
struct ControlPatterns {
    /// Finds a settings file.
    settings_path: Regex,
    /// Finds documentation. Documentation controls nothing.
    documentation_path: Regex,
    /// Finds a path that controls model calls.
    model_control_path: Regex,
    /// Finds a model provider's address or settings.
    provider_route: Regex,
    /// Finds a limit on model calls.
    model_setting: Regex,
    /// Finds a path that controls workers or deploys.
    worker_control_path: Regex,
    /// Finds a file that deploys a service.
    deployment_path: Regex,
    /// Finds an instruction that deploys a service.
    release_instruction: Regex,
    /// Finds a worker's settings.
    worker_setting: Regex,
}

impl MapSignals {
    /// Picks the patterns.
    pub fn load(text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        Ok(Self {
            go_patterns: LinePatterns::load(text_patterns, ["goRoute", "goJob", "goQueryCall"])?,
            rust_patterns: LinePatterns::load(text_patterns, ["rustRoute", "rustJob", "rustQueryCall"])?,
            jvm_patterns: LinePatterns::load(text_patterns, ["jvmRoute", "job", "jvmQueryCall"])?,
            line_patterns: LinePatterns::load(text_patterns, ["route", "job", "queryCall"])?,
            queue_patterns: QueuePatterns {
                queue_depth: text_patterns.get("queueDepth")?,
                watched_queue_list: text_patterns.get("watchedQueueList")?,
                quoted_queue_name: text_patterns.get("quotedQueueName")?,
            },
            control_patterns: ControlPatterns {
                settings_path: text_patterns.get("settingsPath")?,
                documentation_path: text_patterns.get("documentationPath")?,
                model_control_path: text_patterns.get("modelControlPath")?,
                provider_route: text_patterns.get("providerRoute")?,
                model_setting: text_patterns.get("modelSetting")?,
                worker_control_path: text_patterns.get("workerControlPath")?,
                deployment_path: text_patterns.get("deploymentPath")?,
                release_instruction: text_patterns.get("releaseInstruction")?,
                worker_setting: text_patterns.get("workerSetting")?,
            },
        })
    }

    /// Adds a file's signals to its map entry.
    pub fn add_signals(&self, source_text: &str, source_file: &mut SourceFile) {
        let line_patterns = match to_file_language(&source_file.path).name {
            "go" => Some(&self.go_patterns),
            "rust" => Some(&self.rust_patterns),
            "java" | "kotlin" => Some(&self.jvm_patterns),
            // the walk of a C# file and the link of PHP and Ruby files list their lines, and a template starts no work
            "php" | "blade" | "twig" | "csharp" | "ruby" | "erb" | "haml" | "slim" => None,
            _ => Some(&self.line_patterns),
        };

        // list the lines that start work
        if let Some(line_patterns) = line_patterns {
            source_file.routes = list_matching_lines(&line_patterns.route, source_text);
            source_file.jobs = list_matching_lines(&line_patterns.job, source_text);
            source_file.queries = list_matching_lines(&line_patterns.query_call, source_text);
        }

        // list the watched queues and the Performance controls of a file in any language
        let shared_controls = SharedControls {
            watched_queues: self.queue_patterns.list_watched_queues(source_text),
            performance_controls: self.control_patterns.list_controls(&source_file.path, source_text),
        };
        let has_controls = shared_controls.watched_queues.is_some() || shared_controls.performance_controls.is_some();
        source_file.shared_controls = has_controls.then(|| Box::new(shared_controls));
    }
}

impl LinePatterns {
    /// Picks the patterns of one language by the names of its route, its job and its query pattern.
    fn load(
        text_patterns: &TextPatterns,
        [route_name, job_name, query_call_name]: [&str; 3],
    ) -> Result<Self, RuleError> {
        Ok(Self {
            route: text_patterns.get(route_name)?,
            job: text_patterns.get(job_name)?,
            query_call: text_patterns.get(query_call_name)?,
        })
    }
}

/// Lists the lines of a text that match a pattern.
fn list_matching_lines(text_pattern: &Regex, source_text: &str) -> Vec<usize> {
    // a text with no match has no matching line
    if !text_pattern.is_match(source_text) {
        return Vec::new();
    }

    // number the matching lines from one
    source_text
        .split('\n')
        .enumerate()
        .filter(|(_, line_text)| text_pattern.is_match(line_text))
        .map(|(line_index, _)| line_index + 1)
        .collect()
}

impl QueuePatterns {
    /// Lists a hash of each queue name that a depth check watches, or nothing if the file checks no depth.
    fn list_watched_queues(&self, source_text: &str) -> Option<Vec<String>> {
        if !self.queue_depth.is_match(source_text) {
            return None;
        }

        // keep only the literal names of each queue list. the source reader runs no code
        let queue_hashes: BTreeSet<String> = self
            .watched_queue_list
            .captures_iter(source_text)
            .filter_map(|captures| captures.get(1))
            .map(|queue_list| queue_list.as_str())
            .filter(|queue_list| queue_list.len() <= MAXIMUM_QUEUE_LIST_BYTES)
            // hash each queue name. the repository map keeps the hash instead of the name
            .flat_map(|queue_list| self.quoted_queue_name.captures_iter(queue_list))
            .filter_map(|captures| captures.get(1))
            .map(|queue_name| to_content_hash(queue_name.as_str()))
            .collect();
        Some(queue_hashes.into_iter().collect())
    }
}

impl ControlPatterns {
    /// Lists the Performance subjects that a settings file controls, or nothing if the file holds no settings.
    fn list_controls(&self, path: &str, source_text: &str) -> Option<Vec<String>> {
        if !self.settings_path.is_match(path) {
            return None;
        }
        if self.documentation_path.is_match(path) {
            return Some(Vec::new());
        }

        // find what the file controls from its path and from its settings
        let is_model_call_control = self.model_control_path.is_match(path)
            || self.provider_route.is_match(source_text)
            || self.model_setting.is_match(source_text);
        let is_capacity_control = self.worker_control_path.is_match(path)
            || self.deployment_path.is_match(path)
            || self.release_instruction.is_match(source_text)
            || self.worker_setting.is_match(source_text);
        let controls = [
            ("aiCalls", is_model_call_control),
            ("capacityAndDeploys", is_capacity_control),
        ];
        Some(
            controls
                .into_iter()
                .filter(|(_, is_controlled)| *is_controlled)
                .map(|(subject, _)| subject.to_owned())
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads the signals of one file.
    fn read_signals(path: &str, source_text: &str) -> SourceFile {
        let mut source_file = SourceFile {
            path: path.to_owned(),
            ..SourceFile::default()
        };
        MapSignals::load(&TextPatterns::load().unwrap())
            .unwrap()
            .add_signals(source_text, &mut source_file);
        source_file
    }

    #[test]
    fn lists_routes_jobs_and_queries() {
        let source_file = read_signals(
            "src/index.ts",
            "app.GET('/orders', list)\napp.get(path)\nsetInterval(run, 5)\nawait db.select().from(orders)\nconst rows = await sql.query(text)",
        );
        assert_eq!(source_file.routes, [1]);
        assert_eq!(source_file.jobs, [3]);
        assert_eq!(source_file.queries, [4, 5]);
        assert!(source_file.shared_controls.is_none());
    }

    #[test]
    fn reads_the_signals_of_go() {
        let source_file = read_signals(
            "main.go",
            "mux.HandleFunc(\"GET /orders\", list)\nr.Post(\"/orders\", create)\nhttp.Get(\"https://example.com/\")\n\
             time.NewTicker(hour)\ndb.QueryContext(ctx, text)\ndb.Exec(\nr.URL.Query()\nqueries.ListOrders(ctx)",
        );
        assert_eq!(source_file.routes, [1, 2]);
        assert_eq!(source_file.jobs, [4]);
        assert_eq!(source_file.queries, [5, 6, 8]);
    }

    #[test]
    fn reads_the_signals_of_rust() {
        for (route_line, is_route) in [
            ("Router::new().route(\"/orders\", get(list))", true),
            ("Router::new().nest(\"/api\", orders())", true),
            ("web::scope(\"/orders\").service(list)", true),
            ("rocket::build().mount(\"/\", routes![list])", true),
            ("warp::path(\"orders\").and(warp::get())", true),
            ("Server::builder().add_service(OrdersServer::new(orders))", true),
            // a value that is read by its name is no route
            ("row.get(\"id\")", false),
            ("headers.get(\"user-agent\")", false),
            ("client.get(\"https://example.com/\")", false),
        ] {
            assert_eq!(
                read_signals("src/lib.rs", route_line).routes.len(),
                usize::from(is_route),
                "{route_line}"
            );
        }

        // list a job by its schedule and a query by a name that only a query has
        let source_file = read_signals(
            "src/lib.rs",
            "let mut turns = tokio::time::interval(hour);\nstorage.enqueue(order).await;\n\
             sqlx::query!(\"delete from orders\")\n.fetch_one(pool)\nconn.exec_drop(\nurl.query()\nreq.query_string()",
        );
        assert_eq!(source_file.jobs, [1, 2]);
        assert_eq!(source_file.queries, [3, 4, 5]);
    }

    #[test]
    fn reads_the_signals_of_java_and_kotlin() {
        // list each kind of line after its false friends
        let source_text = [
            "headers.get(\"User-Agent\"); Paths.get(\"/etc/hosts\"); @GET(\"/orders\")",
            "app.get(\"/orders\", list)",
            "route(GET(\"/orders\"), list)",
            "    .post(\"/orders\", place)",
            "placeOrder.execute(order)",
            "jdbcTemplate.queryForList(text)",
            "taskScheduler.schedule(task, trigger)",
        ]
        .join("\n");

        // read the same lines in both languages
        for path in [
            "src/main/java/com/acme/Orders.java",
            "src/main/kotlin/com/acme/Orders.kt",
        ] {
            let source_file = read_signals(path, &source_text);
            assert_eq!(source_file.routes, [2, 3, 4]);
            assert_eq!(source_file.queries, [6]);
            assert_eq!(source_file.jobs, [7]);

            // a chained call can be a file's only route
            let chained_text = "routes()\n    .post(\"/orders\", place)";
            assert_eq!(read_signals(path, chained_text).routes, [2]);
        }
    }

    #[test]
    fn needs_a_route_on_one_line() {
        assert_eq!(
            read_signals("src/index.ts", "app.get(\n'/orders', list)").routes,
            [0_usize; 0]
        );
    }

    #[test]
    fn lists_the_queues_a_depth_check_watches() {
        let source_file = read_signals(
            "src/queues.ts",
            "for (const name of ['orders', \"refunds\", other]) { await getWaitingCount(name) }",
        );
        let mut queue_hashes = vec![to_content_hash("orders"), to_content_hash("refunds")];
        queue_hashes.sort();
        assert_eq!(source_file.shared_controls.unwrap().watched_queues, Some(queue_hashes));

        // check that a list past the limit names no watched queue
        let long_list = format!(
            "getWaitingCount(); for (const name of ['orders', {}]) {{}}",
            "1,".repeat(5000)
        );
        assert_eq!(
            read_signals("src/queues.ts", &long_list)
                .shared_controls
                .unwrap()
                .watched_queues,
            Some(Vec::new())
        );
    }

    #[test]
    fn names_what_a_settings_file_controls() {
        for (path, source_text, controls) in [
            ("settings/retry.yml", "attempts: 5", ["aiCalls"].as_slice()),
            ("settings/app.yml", "model_list:\n  - fast", &["aiCalls"]),
            ("settings/app.yml", "replicas: 2", &["capacityAndDeploys"]),
            ("settings/worker.toml", "", &["aiCalls", "capacityAndDeploys"]),
            ("settings/app.properties", "orders.queues=2", &["capacityAndDeploys"]),
            ("settings/app.yml", "name: orders", &[]),
            ("docs/worker.yml", "replicas: 2", &[]),
        ] {
            let shared_controls = read_signals(path, source_text).shared_controls.unwrap();
            let performance_controls = shared_controls.performance_controls.unwrap();
            assert_eq!(performance_controls, controls, "{path}: {source_text}");
        }
    }
}
