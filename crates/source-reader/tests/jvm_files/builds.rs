//! Checks that the Maven modules and the Gradle projects decide between files that declare one package and name.

use crate::support::{list_calls, list_references, read_files};

/// Holds a class `com.acme.Config` with one method.
const CONFIG_TEXT: &str =
    "package com.acme;\n\npublic class Config {\n    public static String read() { return \"\"; }\n}\n";

/// Returns a Java class of the package `com.acme.<package>` that imports `com.acme.Config` and calls it on line 6.
fn to_reader_text(package_name: &str) -> String {
    format!(
        "package com.acme.{package_name};\n\nimport com.acme.Config;\n\npublic class Reader {{\n    String read() {{ return Config.read(); }}\n}}\n"
    )
}

/// Returns the POM of a module with its dependencies on sibling modules.
fn to_module_pom(artifact_id: &str, dependency_names: &[&str]) -> String {
    // write one dependency element for each sibling module
    let to_dependency = |dependency_name: &&str| {
        format!(
            "<dependency><groupId>com.acme</groupId><artifactId>{dependency_name}</artifactId>\
             <version>1.0</version></dependency>"
        )
    };
    let dependencies_text: String = dependency_names.iter().map(to_dependency).collect();

    // write the module below the parent `com.acme:shop`
    format!(
        "<project><parent><groupId>com.acme</groupId><artifactId>shop</artifactId><version>1.0</version></parent>\
         <artifactId>{artifact_id}</artifactId><dependencies>{dependencies_text}</dependencies></project>"
    )
}

#[test]
fn prefers_the_maven_module_that_the_build_reaches() {
    let root_pom = "<project><groupId>com.acme</groupId><artifactId>shop</artifactId><version>1.0</version>\
                    <packaging>pom</packaging><modules><module>api</module><module>tools</module>\
                    <module>core</module><module>web</module></modules></project>";
    let (api_pom, tools_pom) = (to_module_pom("api", &[]), to_module_pom("tools", &[]));
    let (core_pom, web_pom) = (to_module_pom("core", &["api"]), to_module_pom("web", &["core"]));
    let (web_reader, tools_reader) = (to_reader_text("web"), to_reader_text("tools"));
    let source_files = [
        ("pom.xml", root_pom),
        ("api/pom.xml", api_pom.as_str()),
        ("tools/pom.xml", tools_pom.as_str()),
        ("core/pom.xml", core_pom.as_str()),
        ("web/pom.xml", web_pom.as_str()),
        ("api/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("tools/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("web/src/main/java/com/acme/web/Reader.java", web_reader.as_str()),
        ("tools/src/main/java/com/acme/tools/Reader.java", tools_reader.as_str()),
    ];
    let read_result = read_files("performance", &source_files);

    // the web module reaches the api module through the core module. the tools module holds its own class
    assert_eq!(
        list_references(&read_result, "web/src/main/java/com/acme/web/Reader.java"),
        ["api/src/main/java/com/acme/Config.java"]
    );
    assert_eq!(
        list_references(&read_result, "tools/src/main/java/com/acme/tools/Reader.java"),
        ["tools/src/main/java/com/acme/Config.java"]
    );
}

#[test]
fn reads_a_module_coordinate_written_with_properties() {
    let root_pom = "<project><groupId>com.acme</groupId><artifactId>shop</artifactId><version>${revision}</version>\
                    <packaging>pom</packaging><properties><revision>2.1</revision></properties>\
                    <modules><module>api</module><module>tools</module><module>web</module></modules></project>";

    // write three modules below a parent whose version is a property
    let module_start = "<project><parent><groupId>com.acme</groupId><artifactId>shop</artifactId>\
                        <version>${revision}</version></parent>";
    let api_pom = format!("{module_start}<artifactId>api</artifactId></project>");
    let tools_pom = format!("{module_start}<artifactId>tools</artifactId></project>");

    // make the web module depend on the api module through the properties of the project
    let web_pom = format!(
        "{module_start}<artifactId>web</artifactId><dependencies><dependency><groupId>${{project.groupId}}</groupId>\
         <artifactId>api</artifactId><version>${{project.version}}</version></dependency></dependencies></project>"
    );
    let web_reader = to_reader_text("web");
    let source_files = [
        ("pom.xml", root_pom),
        ("api/pom.xml", api_pom.as_str()),
        ("tools/pom.xml", tools_pom.as_str()),
        ("web/pom.xml", web_pom.as_str()),
        ("api/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("tools/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("web/src/main/java/com/acme/web/Reader.java", web_reader.as_str()),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, "web/src/main/java/com/acme/web/Reader.java"),
        ["api/src/main/java/com/acme/Config.java"]
    );
}

/// Reads a Gradle build of four projects and returns what the reader of the `worker` project references.
fn list_worker_references(
    settings_file: (&str, &str),
    core_build: (&str, &str),
    worker_build: (&str, &str),
) -> Vec<String> {
    let worker_reader = "package com.acme.worker\n\nimport com.acme.Config\n\nfun read(): String = Config.read()\n";
    let source_files = [
        settings_file,
        core_build,
        worker_build,
        ("api/build.gradle.kts", "plugins { `java-library` }\n"),
        ("tools/build.gradle.kts", "plugins { `java-library` }\n"),
        ("api/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("tools/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("worker/src/main/kotlin/com/acme/worker/Reader.kt", worker_reader),
    ];
    let read_result = read_files("performance", &source_files);
    list_references(&read_result, "worker/src/main/kotlin/com/acme/worker/Reader.kt")
        .into_iter()
        .map(str::to_owned)
        .collect()
}

#[test]
fn follows_a_gradle_project_dependency_in_both_notations() {
    let kotlin_references = list_worker_references(
        (
            "settings.gradle.kts",
            "include(\":api\", \":core\", \":worker\", \":tools\")\n",
        ),
        (
            "core/build.gradle.kts",
            "dependencies {\n    api(project(\":api\"))\n}\n",
        ),
        (
            "worker/build.gradle.kts",
            "dependencies {\n    implementation(project(\":core\"))\n}\n",
        ),
    );
    assert_eq!(kotlin_references, ["api/src/main/java/com/acme/Config.java"]);

    // read the same build in Groovy
    let groovy_references = list_worker_references(
        ("settings.gradle", "include ':api', ':core', ':worker', ':tools'\n"),
        ("core/build.gradle", "dependencies {\n    api project(':api')\n}\n"),
        (
            "worker/build.gradle",
            "dependencies {\n    implementation project(':core')\n}\n",
        ),
    );
    assert_eq!(groovy_references, ["api/src/main/java/com/acme/Config.java"]);
}

#[test]
fn keeps_main_and_test_source_sets_apart() {
    let fixtures_text =
        "package com.acme;\n\npublic class Fixtures {\n    public static String read() { return \"\"; }\n}\n";
    let reader_text = "package com.acme.orders;\n\nimport com.acme.Fixtures;\n\npublic class Reader {\n    String read() { return Fixtures.read(); }\n}\n";
    let source_files = [
        (
            "pom.xml",
            "<project><groupId>com.acme</groupId><artifactId>shop</artifactId><version>1</version></project>",
        ),
        ("src/main/java/com/acme/Fixtures.java", fixtures_text),
        ("src/test/java/com/acme/Fixtures.java", fixtures_text),
        ("src/main/java/com/acme/orders/Reader.java", reader_text),
        ("src/test/java/com/acme/orders/Reader.java", reader_text),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, "src/main/java/com/acme/orders/Reader.java"),
        ["src/main/java/com/acme/Fixtures.java"]
    );
    assert_eq!(
        list_references(&read_result, "src/test/java/com/acme/orders/Reader.java"),
        ["src/test/java/com/acme/Fixtures.java"]
    );
}

#[test]
fn references_each_candidate_of_an_ambiguous_name() {
    let web_reader = to_reader_text("web");
    let source_files = [
        ("api/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("tools/src/main/java/com/acme/Config.java", CONFIG_TEXT),
        ("web/src/main/java/com/acme/web/Reader.java", web_reader.as_str()),
    ];
    let read_result = read_files("performance", &source_files);
    let reader_path = "web/src/main/java/com/acme/web/Reader.java";
    assert_eq!(
        list_references(&read_result, reader_path),
        [
            "api/src/main/java/com/acme/Config.java",
            "tools/src/main/java/com/acme/Config.java"
        ]
    );
    assert!(list_calls(&read_result, reader_path).is_empty());
}
