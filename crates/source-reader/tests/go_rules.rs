//! Runs each Go rule on code that the rule has to find and on code that the rule has to leave.

use source_reader::language::SyntaxLanguage;
use source_reader::read_request::InspectionKind;
use source_reader::static_checks::{ParsedFile, StaticChecks};
use source_reader::syntax_tree::{PARSE_TIME_LIMIT, parse_source};
use source_reader::text_rules::text_patterns::TextPatterns;

/// Lists the checks that match a Go file, each with its line and what it saw.
fn list_checks(inspection_kind: InspectionKind, source_text: &str) -> Vec<String> {
    let syntax_root = parse_source(source_text, SyntaxLanguage::Go, PARSE_TIME_LIMIT).unwrap();
    let parsed_file = ParsedFile {
        language: SyntaxLanguage::Go,
        syntax_root: &syntax_root,
    };
    let static_checks = StaticChecks::load(inspection_kind, &TextPatterns::load().unwrap()).unwrap();

    // list each check with its line and a Security check with the call that it saw
    static_checks
        .list_candidates("internal/orders/orders.go", source_text, Some(parsed_file))
        .into_iter()
        // every Security observation ends the same way
        .map(|candidate| {
            let observation = candidate.check_observation.unwrap_or_default();
            let sink_name = observation.trim_end_matches(" with a value that is not constant");

            // end a check with no observation at its line
            format!("{}:{} {sink_name}", candidate.check_name, candidate.line)
                .trim_end()
                .to_owned()
        })
        .collect()
}

/// Checks what a rule sees in the body of a Go function. The function starts on line one.
fn assert_body(inspection_kind: InspectionKind, body_text: &str, expected_checks: &[&str]) {
    let source_text = format!("package orders; func run(ctx context.Context, id string) {{ {body_text} }}\n");
    assert_eq!(
        list_checks(inspection_kind, &source_text),
        expected_checks,
        "{body_text}"
    );
}

/// Checks that a kind's rules see nothing in any of the bodies.
fn assert_no_checks(inspection_kind: InspectionKind, bodies: &[&str]) {
    for body_text in bodies {
        assert_body(inspection_kind, body_text, &[]);
    }
}

#[test]
fn finds_a_query_in_a_loop() {
    for query_call in [
        "db.QueryRowContext(ctx, text, order.ID)",
        "s.repo.Find(order.ID)",
        "tx.Exec(text)",
        "s.queries.ListItems(ctx, order.ID)",
        "row := tx.QueryRow(text, id).Scan(&order)",
    ] {
        let loop_text = format!("for _, order := range orders {{ if order.Open {{ {query_call} }} }}");
        assert_body(InspectionKind::Performance, &loop_text, &["loopQuery:1"]);
    }
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "db.Exec(text, id)",
            "for _, order := range orders { r.URL.Query() }",
            "for _, order := range orders { names.Find(order) }",
            // the rows are read once
            "for rows := queries.List(ctx); rows.Next(); { rows.Scan(&id) }",
        ],
    );
}

#[test]
fn finds_a_read_with_no_limit() {
    for unbounded_read in [
        "db.QueryContext(ctx, \"SELECT id FROM orders\")",
        "db.Select(&orders, `select * from orders where customer = $1`, id)",
        "db.Where(\"open\").Find(&orders)",
    ] {
        assert_body(InspectionKind::Performance, unbounded_read, &["unboundedRead:1"]);
    }
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "db.QueryContext(ctx, \"SELECT id FROM orders LIMIT 50\")",
            "db.Query(\"SELECT count(*) FROM orders\")",
            "db.QueryRow(\"SELECT id FROM orders WHERE id = $1\", id)",
            "db.Query(\"UPDATE orders SET open = false RETURNING id\")",
            "db.Limit(50).Find(&orders)",
        ],
    );
}

#[test]
fn finds_a_blocking_call() {
    for blocking_call in [
        "os.ReadFile(id)",
        "time.Sleep(time.Second)",
        "http.Get(id)",
        "exec.Command(\"ls\").Run()",
        "command.CombinedOutput()",
    ] {
        assert_body(InspectionKind::Performance, blocking_call, &["blockingRequest:1"]);
    }
    assert_no_checks(
        InspectionKind::Performance,
        &[
            "server.Run()",
            "r.Get(\"/orders\", list)",
            "client.Do(request)",
            "io.ReadAll(body)",
        ],
    );
}

#[test]
fn finds_a_model_call() {
    for model_call in [
        "client.CreateChatCompletion(ctx, request)",
        "client.Chat.Completions.New(ctx, params)",
        "client.Messages.NewStreaming(ctx, params)",
        "model.GenerateContent(ctx, genai.Text(id))",
        "bedrock.InvokeModel(ctx, input)",
    ] {
        assert_body(InspectionKind::Performance, model_call, &["modelCall:1"]);
    }
    assert_no_checks(
        InspectionKind::Performance,
        &["errors.New(id)", "orders.New(ctx)", "messages.Newest(ctx)"],
    );
}

#[test]
fn finds_a_worker() {
    for worker_registration in [
        "asynq.NewServer(options, config)",
        "w := worker.New(client, id, worker.Options{})",
        "river.AddWorker(workers, &orderWorker{})",
        "kafka.NewReader(config)",
        "channel.QueueDeclare(id, true, false, false, false, nil)",
    ] {
        assert_body(InspectionKind::Performance, worker_registration, &["workerQueue:1"]);
    }
    assert_no_checks(
        InspectionKind::Performance,
        &["http.NewServer(config)", "store.New(id)", "kafka.NewWriter(config)"],
    );
}

#[test]
fn finds_a_long_function_and_deep_nesting() {
    let body_lines = "\n\trun()".repeat(78);
    for (declaration, expected_name) in [
        ("func run() {", "FuncDecl"),
        ("func (s *Store) run() {", "FuncDecl"),
        ("var run = func() {", "FuncLit"),
    ] {
        let source_text = format!("package orders\n{declaration}{body_lines}\n}}\n");
        assert_eq!(list_checks(InspectionKind::Quality, &source_text), [""; 0]);
        let long_text = source_text.replace("\n}\n", "\n\trun()\n}\n");
        assert_eq!(
            list_checks(InspectionKind::Quality, &long_text),
            [format!("functionStructure:2 {expected_name}")]
        );
    }

    // check that the rule marks the fourth level
    for (statement, expected_name) in [
        ("if open { run() }", "IfStmt"),
        ("for range items { run() }", "ForStmt"),
        ("switch id { case id: run() }", "SwitchStmt"),
        ("switch value.(type) { case string: run() }", "TypeSwitchStmt"),
        ("select { case <-done: run() }", "SelectStmt"),
    ] {
        let expected_check = format!("functionStructure:1 {expected_name}");
        assert_body(
            InspectionKind::Quality,
            &format!("for range orders {{ if open {{ switch id {{ default: {statement} }} }} }}"),
            &[&expected_check],
        );
    }
}

#[test]
fn finds_a_shell_command() {
    assert_body(
        InspectionKind::Security,
        "exec.Command(\"sh\", \"-c\", id)",
        &["shellCommand:1 exec.Command"],
    );
    assert_body(
        InspectionKind::Security,
        "exec.CommandContext(ctx, \"git\", \"clone\", \"https://\"+id)",
        &["shellCommand:1 exec.CommandContext"],
    );
    assert_no_checks(
        InspectionKind::Security,
        &[
            "exec.Command(\"ls\", \"-l\")",
            "exec.CommandContext(ctx, \"ls\")",
            "bot.Command(id)",
        ],
    );
}

#[test]
fn finds_a_query_built_from_values() {
    for (query_call, expected_name) in [
        ("db.Query(\"SELECT id FROM orders WHERE id = \" + id)", "db.Query"),
        (
            "s.db.ExecContext(ctx, fmt.Sprintf(\"DELETE FROM orders WHERE id = %s\", id))",
            "db.ExecContext",
        ),
        (
            "connect().QueryRow(`SELECT id FROM orders WHERE id = '` + id + `'`)",
            "QueryRow",
        ),
        ("db.Where(\"id = \" + id).First(&order)", "db.Where"),
        (
            "text := fmt.Sprintf(\"select id from orders where id = '%s'\", id); db.Query(text)",
            "fmt.Sprintf",
        ),
    ] {
        assert_body(
            InspectionKind::Security,
            query_call,
            &[&format!("rawQuery:1 {expected_name}")],
        );
    }
    assert_no_checks(
        InspectionKind::Security,
        &[
            "db.Query(\"SELECT id FROM orders WHERE id = $1\", id)",
            "db.Query(\"SELECT id \" + \"FROM orders\")",
            "db.Query(text, id)",
            "pages.Where(\"id = \" + id)",
            "text := fmt.Sprintf(\"update %s failed\", id); log.Print(text)",
        ],
    );
}

#[test]
fn finds_raw_html() {
    assert_body(
        InspectionKind::Security,
        "template.HTML(id)",
        &["rawHtml:1 template.HTML"],
    );
    assert_body(
        InspectionKind::Security,
        "fmt.Fprintf(w, \"<h1>%s</h1>\", id)",
        &["rawHtml:1 fmt.Fprintf"],
    );
    assert_body(
        InspectionKind::Security,
        "fmt.Fprint(w, \"<h1>\"+id)",
        &["rawHtml:1 fmt.Fprint"],
    );
    assert_no_checks(
        InspectionKind::Security,
        &[
            "template.HTML(\"<hr>\")",
            "fmt.Fprint(w, \"<hr>\")",
            "fmt.Fprintf(w, \"order %s\", id)",
            "template.Must(page)",
        ],
    );
}

#[test]
fn finds_a_file_system_path() {
    for (file_call, expected_name) in [
        ("os.ReadFile(filepath.Join(\"reports\", id))", "os.ReadFile"),
        ("os.Open(id)", "os.Open"),
        ("http.ServeFile(w, r, \"reports/\"+id)", "http.ServeFile"),
    ] {
        assert_body(
            InspectionKind::Security,
            file_call,
            &[&format!("fileSystemPath:1 {expected_name}")],
        );
    }
    assert_no_checks(
        InspectionKind::Security,
        &[
            "os.ReadFile(\"settings.json\")",
            "os.WriteFile(\"order.json\", id, 0o600)",
            "http.ServeFile(w, r, \"index.html\")",
            "os.Getenv(id)",
        ],
    );
}

#[test]
fn finds_a_request_url() {
    for (request_call, expected_name) in [
        ("http.Get(id)", "http.Get"),
        ("http.Post(\"https://\"+id, \"text/plain\", nil)", "http.Post"),
        ("http.NewRequest(\"GET\", id, nil)", "http.NewRequest"),
        (
            "http.NewRequestWithContext(ctx, http.MethodGet, id, nil)",
            "http.NewRequestWithContext",
        ),
    ] {
        assert_body(
            InspectionKind::Security,
            request_call,
            &[&format!("requestUrl:1 {expected_name}")],
        );
    }
    assert_no_checks(
        InspectionKind::Security,
        &[
            "http.Get(\"https://example.com\")",
            "http.NewRequestWithContext(ctx, http.MethodGet, \"https://example.com\", nil)",
            "cache.Get(id)",
        ],
    );
}

#[test]
fn ignores_a_comment_that_turns_rules_off() {
    assert_eq!(
        list_checks(
            InspectionKind::Security,
            "package orders\nfunc run(id string) {\n\t// ast-grep-ignore\n\texec.Command(id) // ast-grep-ignore\n}\n"
        ),
        ["shellCommand:4 exec.Command"]
    );
}
