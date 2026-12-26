//! Checks which files are parsed as syntax, the structure candidates of a Quality read, the text rules that a parsed
//! file keeps and the entries of a Gradle build script.

use source_reader::read_result::ReadResult;

use crate::support::{find_reading, list_checks, list_references, read_files};

/// Lists a file's symbols, each as its name and its lines.
fn list_symbols(read_result: &ReadResult, path: &str) -> Vec<String> {
    let source_symbols = &find_reading(read_result, path).source_file.symbols;
    source_symbols
        .iter()
        .map(|source_symbol| {
            format!(
                "{} {}-{}",
                source_symbol.name, source_symbol.line, source_symbol.end_line
            )
        })
        .collect()
}

#[test]
fn parses_a_kotlin_script_beside_a_java_file_and_reads_scala_as_lines() {
    // write a Java class, a Kotlin file and a Kotlin script that use the class, and a Scala class
    let service_path = "src/main/java/com/acme/orders/OrderService.java";
    let worker_path = "src/main/kotlin/com/acme/jobs/OrderWorker.kt";
    let service_text = "package com.acme.orders;\n\npublic class OrderService {\n    public void close() {\n    }\n}\n";
    let worker_text = "package com.acme.jobs\n\nimport com.acme.orders.OrderService\n\nfun closeOrders(service: OrderService) {\n    service.close()\n}\n";
    let script_text =
        "import com.acme.orders.OrderService\n\nfun release(service: OrderService) {\n    service.close()\n}\n";

    // read the four files in one batch
    let source_files = [
        (service_path, service_text),
        (worker_path, worker_text),
        ("scripts/release.main.kts", script_text),
        (
            "scripts/Report.scala",
            "class Report {\n  def print(): Unit = {\n  }\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // expect a range for each parsed symbol and an edge to the Java class
    assert_eq!(
        list_symbols(&read_result, service_path),
        ["OrderService 3-6", "close 4-5"]
    );
    assert_eq!(list_symbols(&read_result, worker_path), ["closeOrders 5-7"]);
    assert_eq!(list_symbols(&read_result, "scripts/release.main.kts"), ["release 3-5"]);
    for path in [worker_path, "scripts/release.main.kts"] {
        assert_eq!(list_references(&read_result, path), [service_path], "{path}");
    }

    // expect a symbol that a text pattern found to end before the next symbol or at the end of the file
    assert_eq!(
        list_symbols(&read_result, "scripts/Report.scala"),
        ["Report 1-1", "print 2-5"]
    );
}

#[test]
fn maps_and_checks_a_file_with_a_syntax_error() {
    let java_path = "src/main/java/com/acme/orders/OrderJob.java";
    let java_text = "package com.acme.orders;\n\npublic class OrderJob {\n    void run(String name) throws Exception {\n        Runtime.getRuntime().exec(\"sh \" + name);\n    }\n\n    void stop() {\n";
    let kotlin_path = "src/main/kotlin/com/acme/orders/Cleanup.kt";
    let kotlin_text = "package com.acme.orders\n\nfun clean(name: String) {\n    Runtime.getRuntime().exec(\"sh \" + name)\n}\n\nval total =\n";
    let read_result = read_files("security", &[(java_path, java_text), (kotlin_path, kotlin_text)]);
    assert!(read_result.unread_paths.is_empty());

    // expect the symbols and the candidate in front of the error
    assert!(list_symbols(&read_result, java_path).contains(&"run 4-6".to_owned()));
    assert!(list_symbols(&read_result, kotlin_path).contains(&"clean 3-5".to_owned()));
    for (path, expected_line) in [(java_path, 5), (kotlin_path, 4)] {
        let found_checks = list_checks(&read_result, path);
        let expected_check = format!("shellCommand:{expected_line} ");
        assert!(
            found_checks.iter().any(|check| check.starts_with(&expected_check)),
            "{found_checks:?}"
        );
    }
}

#[test]
fn reports_a_long_java_method_and_a_long_kotlin_function() {
    // write a Java method and a Kotlin function that are too long
    let blank_lines = "\n".repeat(81);
    let java_path = "src/main/java/com/acme/orders/Long.java";
    let java_text = format!("package com.acme.orders;\n\npublic class Long {{\n    void run() {{{blank_lines}}}\n}}\n");
    let kotlin_path = "src/main/kotlin/com/acme/orders/Long.kt";
    let kotlin_text = format!("package com.acme.orders\n\nfun run() {{{blank_lines}}}\n");

    // write a short Kotlin function that nests too deep
    let nested_path = "src/main/kotlin/com/acme/orders/Nested.kt";
    let nested_text = "package com.acme.orders\n\nfun run(a: Boolean) {\n    if (a) {\n        for (b in 1..2) {\n            while (a) {\n                if (b > 1) {\n                }\n            }\n        }\n    }\n}\n";
    let source_files = [
        (java_path, java_text.as_str()),
        (kotlin_path, kotlin_text.as_str()),
        (nested_path, nested_text),
    ];
    let read_result = read_files("quality", &source_files);
    assert_eq!(
        list_checks(&read_result, java_path),
        ["functionStructure:4 MethodDeclaration"]
    );
    assert_eq!(
        list_checks(&read_result, kotlin_path),
        ["functionStructure:3 FunctionDeclaration"]
    );
    assert_eq!(
        list_checks(&read_result, nested_path),
        ["functionStructure:7 IfExpression"]
    );
}

#[test]
fn keeps_only_the_release_text_matches_of_a_parsed_file() {
    let class_text = "package com.acme.deploy;\n\npublic class Release {\n    // rollout of the service\n    String route = \"/v1/chat/completions\";\n    Object queue = createQueue(\"orders\");\n}\n";
    let java_path = "src/main/java/com/acme/deploy/Release.java";
    let scala_path = "src/main/scala/com/acme/deploy/Release.scala";
    let read_result = read_files("performance", &[(java_path, class_text), (scala_path, class_text)]);

    // a language with no grammar keeps every text match
    assert_eq!(
        list_checks(&read_result, scala_path),
        ["release:1", "modelCall:5", "workerQueue:6"]
    );
    assert_eq!(list_checks(&read_result, java_path), ["release:1"]);
}

#[test]
fn gives_a_gradle_build_script_an_entry_with_nothing_in_it() {
    let dependencies_text = "    implementation(\"com.acme:core:$coreVersion\")\n".repeat(90);
    let build_text = format!(
        "import java.io.File\n\nplugins {{\n    kotlin(\"jvm\")\n}}\n\nval coreVersion = \"1.4.0\"\n\ndependencies {{\n{dependencies_text}}}\n\n\
         tasks.register(\"deploy\") {{\n    doLast {{\n        Runtime.getRuntime().exec(\"kubectl apply -f \" + project.name)\n        File(project.name).readText()\n    }}\n}}\n"
    );
    let settings_text = "rootProject.name = \"shop\"\ninclude(\":api\")\n";
    let source_files = [
        ("build.gradle.kts", build_text.as_str()),
        ("settings.gradle.kts", settings_text),
    ];
    for inspection_kind in ["performance", "quality", "security", "upgrades"] {
        let read_result = read_files(inspection_kind, &source_files);
        for (path, _) in source_files {
            // expect no symbol and no edge in the map entry
            let file_reading = find_reading(&read_result, path);
            let source_file = &file_reading.source_file;
            assert_eq!(source_file.symbols.iter().count(), 0, "{inspection_kind} {path}");
            assert!(source_file.references.is_empty() && source_file.unresolved.is_empty());
            assert!(source_file.resolved_packages.is_empty() && source_file.calls.is_empty());

            // expect no candidate and no package use
            assert!(file_reading.candidates.is_empty(), "{inspection_kind} {path}");
            assert_eq!(file_reading.call_sites.package_call_sites.iter().count(), 0);
        }
    }
}
