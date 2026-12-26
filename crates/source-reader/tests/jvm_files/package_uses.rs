//! Checks the uses of classes from packages outside the selection, which a Tech Stack read returns.

use crate::support::{find_reading, list_package_uses, read_files};

/// Names the Java file that uses a library class.
const PARSER_PATH: &str = "src/main/java/com/acme/orders/OrderParser.java";

/// Holds a class that calls a library class on line 9.
const PARSER_TEXT: &str = r"package com.acme.orders;

import com.fasterxml.jackson.databind.ObjectMapper;

public class OrderParser {
    private final ObjectMapper objectMapper;

    Object parse(String text) throws Exception {
        return objectMapper.readValue(text, Object.class);
    }
}
";

#[test]
fn returns_a_use_of_a_library_class() {
    let read_result = read_files("upgrades", &[(PARSER_PATH, PARSER_TEXT)]);
    assert_eq!(
        list_package_uses(&read_result, PARSER_PATH),
        ["com.fasterxml.jackson.databind.ObjectMapper ObjectMapper.readValue:9 x1"]
    );
}

#[test]
fn returns_each_use_under_a_kotlin_import_alias() {
    let client_path = "src/main/kotlin/com/acme/orders/Clients.kt";
    let client_text =
        "package com.acme.orders\n\nimport okhttp3.OkHttpClient as Http\n\nval first = Http()\nval second = Http()\n";
    let read_result = read_files("upgrades", &[(client_path, client_text)]);
    assert_eq!(
        list_package_uses(&read_result, client_path),
        [
            "okhttp3.OkHttpClient Http.OkHttpClient:5 x1",
            "okhttp3.OkHttpClient Http.OkHttpClient:6 x1"
        ]
    );
}

#[test]
fn returns_a_call_of_an_imported_extension_function() {
    let client_path = "src/main/kotlin/com/acme/orders/Clients.kt";
    let client_text = r#"package com.acme.orders

import com.vendor.slugify as toSlug
import java.io.File
import kotlinx.coroutines.delay
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.asRequestBody

val jsonType = "application/json".toMediaType()

fun body(file: File) = file.asRequestBody(jsonType)

fun slug(text: String) = text.toSlug()

suspend fun wait(service: Service) {
    delay(100)
    service.delay(100)
}
"#;

    // the second call of `delay` can be a member of the service
    let read_result = read_files("upgrades", &[(client_path, client_text)]);
    assert_eq!(
        list_package_uses(&read_result, client_path),
        [
            "okhttp3.MediaType.Companion.toMediaType toMediaType.toMediaType:9 x1",
            "okhttp3.RequestBody.Companion.asRequestBody asRequestBody.asRequestBody:11 x1",
            "com.vendor.slugify toSlug.slugify:13 x1",
            "kotlinx.coroutines.delay delay.delay:16 x1"
        ]
    );
}

#[test]
fn leaves_an_imported_function_name_that_several_calls_share() {
    let names_path = "src/main/kotlin/com/acme/orders/Names.kt";
    let names_text = r#"package com.acme.orders

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

fun list(updates: Flow<Order>) = updates.map { it.name }

fun list(orders: List<Order>) = orders.map { it.name }

fun ask(screen: Screen) {
    screen.scope.launch { save() }
    screen.permission.launch(CAMERA)
}
"#;

    // the `map` on line 9 is Kotlin's own function, and the `launch` on line 13 can be a member
    let read_result = read_files("upgrades", &[(names_path, names_text)]);
    assert_eq!(
        list_package_uses(&read_result, names_path),
        ["kotlinx.coroutines.flow.Flow Flow.map:7 x1"]
    );
}

#[test]
fn leaves_the_names_behind_a_wildcard_import() {
    let java_path = "src/main/java/com/acme/orders/OrderRows.java";
    let java_text = "package com.acme.orders;\n\nimport org.springframework.jdbc.core.*;\n\nclass OrderRows {\n    JdbcTemplate jdbcTemplate;\n    void list() {\n        jdbcTemplate.queryForList(\"select 1\");\n    }\n}\n";
    let kotlin_path = "src/main/kotlin/com/acme/orders/Ticks.kt";
    let kotlin_text =
        "package com.acme.orders\n\nimport kotlinx.coroutines.*\n\nsuspend fun tick() {\n    delay(100)\n}\n";

    // a generated class of the file's own package is closer than the wildcard and no file shows it
    let read_result = read_files("upgrades", &[(java_path, java_text), (kotlin_path, kotlin_text)]);
    assert!(list_package_uses(&read_result, java_path).is_empty());
    assert!(list_package_uses(&read_result, kotlin_path).is_empty());
}

#[test]
fn leaves_a_project_class_of_the_same_simple_name() {
    let mapper_path = "src/main/java/com/acme/orders/ObjectMapper.java";
    let mapper_text = "package com.acme.orders;\n\npublic class ObjectMapper {\n    Object readValue(String text, Class<?> type) { return text; }\n}\n";
    let parser_text = PARSER_TEXT.replace("import com.fasterxml.jackson.databind.ObjectMapper;\n", "");
    let read_result = read_files("upgrades", &[(PARSER_PATH, &parser_text), (mapper_path, mapper_text)]);
    assert!(list_package_uses(&read_result, PARSER_PATH).is_empty());
}

#[test]
fn leaves_the_names_of_the_platform() {
    let java_path = "src/main/java/com/acme/orders/Events.java";
    let java_text = "package com.acme.orders;\n\nimport java.util.ArrayList;\nimport java.util.List;\nimport jdk.jfr.Event;\n\npublic class Events {\n    List<Event> list() {\n        List<Event> events = new ArrayList<>();\n        events.add(new Event() {});\n        return events;\n    }\n}\n";
    let kotlin_path = "src/main/kotlin/com/acme/orders/Queue.kt";
    let kotlin_text = "package com.acme.orders\n\nimport kotlin.collections.ArrayDeque\n\nfun queue(): ArrayDeque<String> {\n    val waiting = ArrayDeque<String>()\n    waiting.addLast(\"a\")\n    return waiting\n}\n";

    // expect no package use for `java.util`, `jdk.jfr` and `kotlin.collections`, which come with the platform
    let read_result = read_files("upgrades", &[(java_path, java_text), (kotlin_path, kotlin_text)]);
    assert!(list_package_uses(&read_result, java_path).is_empty());
    assert!(list_package_uses(&read_result, kotlin_path).is_empty());
}

#[test]
fn returns_no_package_use_to_the_other_kinds() {
    for inspection_kind in ["performance", "quality", "security"] {
        let read_result = read_files(inspection_kind, &[(PARSER_PATH, PARSER_TEXT)]);
        assert!(
            list_package_uses(&read_result, PARSER_PATH).is_empty(),
            "{inspection_kind}"
        );
    }
}

#[test]
fn groups_the_repeated_uses_of_one_file() {
    // read a value on lines 9, 11, 13 and 15 and write one on the lines after them
    let calls_text =
        "        objectMapper.readValue(text, Object.class);\n        objectMapper.writeValueAsString(text);\n";
    let repeated_text = PARSER_TEXT.replace(
        "        return objectMapper.readValue(text, Object.class);\n",
        &calls_text.repeat(4),
    );
    let read_result = read_files("upgrades", &[(PARSER_PATH, &repeated_text)]);
    let parser_reading = find_reading(&read_result, PARSER_PATH);
    let call_sites: Vec<_> = parser_reading.call_sites.package_call_sites.iter().collect();
    let grouped_uses: Vec<_> = call_sites
        .iter()
        .map(|call_site| (&*call_site.api, call_site.line, call_site.additional_lines.as_slice()))
        .collect();

    // expect the place in the file's list and the line of each other use
    assert_eq!(
        grouped_uses,
        [
            ("readValue", 9, [(2, 11), (4, 13), (6, 15)].as_slice()),
            ("writeValueAsString", 10, [(3, 12), (5, 14), (7, 16)].as_slice())
        ]
    );
}

#[test]
fn counts_the_calls_on_a_line_and_reads_a_static_call() {
    let client_path = "src/main/java/com/acme/orders/Clients.java";
    let client_text = r#"package com.acme.orders;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import org.apache.commons.lang3.StringUtils;

public class Clients {
    Object call(OkHttpClient client, String address) throws Exception {
        Request request = new Request.Builder().url(StringUtils.trim(address)).build();
        return client.newCall(request).execute();
    }
}
"#;
    let read_result = read_files("upgrades", &[(client_path, client_text)]);
    assert_eq!(
        list_package_uses(&read_result, client_path),
        [
            "org.apache.commons.lang3.StringUtils StringUtils.trim:9 x4",
            "okhttp3.OkHttpClient OkHttpClient.newCall:10 x2"
        ]
    );
}

#[test]
fn gives_each_call_of_a_chain_the_line_of_its_name() {
    let java_path = "src/main/java/com/acme/orders/Clients.java";
    let java_text = r"package com.acme.orders;

import okhttp3.OkHttpClient;
import okhttp3.Request;

public class Clients {
    Object call(OkHttpClient client, Request request) throws Exception {
        return client
            .newBuilder(
                request);
    }
}
";
    let kotlin_path = "src/main/kotlin/com/acme/orders/Clients.kt";
    let kotlin_text = "package com.acme.orders\n\nimport okhttp3.OkHttpClient\n\nfun call(client: OkHttpClient) =\n    client\n        .newBuilder()\nfun limit(client: OkHttpClient) =\n    client\n        .callTimeoutMillis\n";

    // expect the line that holds the name. the chain starts on an earlier line
    let read_result = read_files("upgrades", &[(java_path, java_text), (kotlin_path, kotlin_text)]);
    assert_eq!(
        list_package_uses(&read_result, java_path),
        ["okhttp3.OkHttpClient OkHttpClient.newBuilder:9 x1"]
    );
    assert_eq!(
        list_package_uses(&read_result, kotlin_path),
        [
            "okhttp3.OkHttpClient OkHttpClient.newBuilder:7 x1",
            "okhttp3.OkHttpClient OkHttpClient.callTimeoutMillis:10 x1"
        ]
    );
}
