//! Checks the Java and Kotlin Security candidates. An operation counts only if an operand can change.

use crate::support::{list_checks, read_files};

/// Names the Java file that the tests read.
const JAVA_PATH: &str = "src/main/java/com/acme/orders/OrderDao.java";

/// Starts a Java class whose method body the tests write. The body starts on line 26.
const JAVA_START: &str = r#"package com.acme.orders;

import android.database.sqlite.SQLiteDatabase;
import jakarta.persistence.EntityManager;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.file.Paths;
import java.sql.Connection;
import java.sql.Statement;
import javax.script.ScriptEngine;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.reactive.function.client.WebClient;

public class OrderDao {
    private static final String TABLE = "orders";
    private static final String SELECT_OPEN = "select * from " + TABLE + " where open";
    private Statement statement;
    private Connection connection;
    private NamedParameterJdbcTemplate namedTemplate;
    private JdbcClient jdbcClient;
    private EntityManager entityManager;
    private SQLiteDatabase database;
    private WebClient webClient;

    void run(String name, ScriptEngine engine, HttpServletResponse response, java.util.Map<String, Object> values) throws Exception {
"#;

/// Lists the Security candidates of a Java method body, each as its check, its line and its operation.
fn list_java_checks(body_text: &str) -> Vec<String> {
    let source_text = format!("{JAVA_START}{body_text}\n    }}\n}}\n");
    list_checks(&read_files("security", &[(JAVA_PATH, &source_text)]), JAVA_PATH)
}

#[test]
fn finds_a_query_built_from_a_value() {
    let body_text = r#"        statement.executeQuery("select * from orders where name = '" + name + "'");
        statement.executeUpdate(String.format("delete from orders where name = '%s'", name));
        connection.prepareCall("call close_order(" + name + ")");
        namedTemplate.queryForList("select * from orders where name = " + name, values);
        jdbcClient.sql("select * from " + name);
        entityManager.createNativeQuery("select * from " + name);
        database.rawQuery("select * from orders where name = " + name, null);
        database.execSQL("delete from orders where name = " + name);
        connection.createStatement().execute("drop table " + name);"#;
    assert_eq!(
        list_java_checks(body_text),
        [
            "rawQuery:26 Java Statement.executeQuery",
            "rawQuery:27 Java Statement.executeUpdate",
            "rawQuery:28 Java Connection.prepareCall",
            "rawQuery:29 Java NamedParameterJdbcTemplate.queryForList",
            "rawQuery:30 Java JdbcClient.sql",
            "rawQuery:31 Java EntityManager.createNativeQuery",
            "rawQuery:32 Java SQLiteDatabase.rawQuery",
            "rawQuery:33 Java SQLiteDatabase.execSQL",
            "rawQuery:34 Java Connection.createStatement.execute"
        ]
    );
}

#[test]
fn lists_a_repeated_operation_of_one_line_once() {
    let body_text = "        statement.execute(name); entityManager.createNativeQuery(name); statement.execute(name);";
    assert_eq!(
        list_java_checks(body_text),
        [
            "rawQuery:26 Java Statement.execute",
            "rawQuery:26 Java EntityManager.createNativeQuery"
        ]
    );
}

#[test]
fn clears_a_query_built_from_constants() {
    let body_text = r#"        statement.executeQuery("select * from orders");
        statement.executeQuery("select * from " + TABLE + " where open");
        statement.executeQuery(SELECT_OPEN);
        namedTemplate.queryForList("select * from orders where name = :name", values);
        entityManager.createNativeQuery("select * from " + OrderDao.TABLE);
        database.rawQuery("select * from orders where name = ?", new String[] { name });"#;
    assert!(list_java_checks(body_text).is_empty());
}

#[test]
fn reads_a_kotlin_template_and_a_constant() {
    let kotlin_path = "src/main/kotlin/com/acme/orders/OrderQueries.kt";
    let kotlin_text = r#"package com.acme.orders

import java.sql.Statement

const val TABLE = "orders"

fun read(statement: Statement, name: String) {
    statement.executeQuery("select * from $TABLE where open")
    statement.executeQuery("select * from ${TABLE} where open")
    statement.executeQuery("select * from orders where name = '$name'")
    statement.executeQuery("select * from orders where name = '${name.trim()}'")
}
"#;
    let read_result = read_files("security", &[(kotlin_path, kotlin_text)]);
    assert_eq!(
        list_checks(&read_result, kotlin_path),
        [
            "rawQuery:10 Kotlin Statement.executeQuery",
            "rawQuery:11 Kotlin Statement.executeQuery"
        ]
    );
}

#[test]
fn reads_a_constant_of_another_file() {
    let java_path = "src/main/java/com/acme/orders/Reader.java";
    let kotlin_path = "src/main/kotlin/com/acme/orders/Reader.kt";
    let source_files = [
        (
            "src/main/java/com/acme/shared/Tables.java",
            "package com.acme.shared;\n\npublic class Tables {\n    public static final String ORDERS = \"orders\";\n    public static String current = \"orders\";\n}\n",
        ),
        (
            "src/main/kotlin/com/acme/shared/Names.kt",
            "package com.acme.shared\n\nconst val PARCELS = \"parcels\"\n\nvar selected = \"parcels\"\n",
        ),
        (
            java_path,
            "package com.acme.orders;\n\nimport static com.acme.shared.Tables.ORDERS;\nimport static com.acme.shared.Tables.current;\nimport java.sql.Statement;\n\npublic class Reader {\n    void read(Statement statement) throws Exception {\n        statement.executeQuery(\"select * from \" + ORDERS);\n        statement.executeQuery(\"select * from \" + current);\n    }\n}\n",
        ),
        (
            kotlin_path,
            "package com.acme.orders\n\nimport com.acme.shared.PARCELS\nimport com.acme.shared.selected\nimport java.sql.Statement\n\nfun read(statement: Statement) {\n    statement.executeQuery(\"select * from $PARCELS\")\n    statement.executeQuery(\"select * from $selected\")\n}\n",
        ),
    ];
    let read_result = read_files("security", &source_files);
    assert_eq!(
        list_checks(&read_result, java_path),
        ["rawQuery:10 Java Statement.executeQuery"]
    );
    assert_eq!(
        list_checks(&read_result, kotlin_path),
        ["rawQuery:9 Kotlin Statement.executeQuery"]
    );
}

#[test]
fn reads_the_values_of_a_companion() {
    let kotlin_path = "src/main/kotlin/com/acme/orders/DepotClient.kt";
    let kotlin_text = r#"package com.acme.orders

import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import org.springframework.web.client.RestTemplate
import org.springframework.web.reactive.function.client.WebClient

class DepotClient(private val restTemplate: RestTemplate) {
    private val statusClient = WebClient.create(STATUS_ADDRESS)

    fun read(code: String) {
        restTemplate.getForObject(DEPOT_ADDRESS, String::class.java, code)
        restTemplate.getForObject(DEPOT_ADDRESS + code, String::class.java)
        restTemplate.getForObject("$DEPOT_ADDRESS/$VERSION", String::class.java)
        Files.readString(FOLDER.resolve(code))
        ARCHIVE_CLIENT.getForObject("https://archive.internal/$code", String::class.java)
    }

    class Reader {
        fun open() = File(FILE_NAME)
    }

    private companion object {
        const val DEPOT_ADDRESS = "https://depots.internal/{code}"
        const val STATUS_ADDRESS = "https://status.internal"
        const val FILE_NAME = "depots.csv"
        val FOLDER: Path = Path.of("/var/depots")
        val ARCHIVE_CLIENT = RestTemplate()
    }
}

const val VERSION = "v2"
"#;
    let read_result = read_files("security", &[(kotlin_path, kotlin_text)]);
    assert_eq!(
        list_checks(&read_result, kotlin_path),
        [
            "requestUrl:14 Kotlin RestTemplate.getForObject",
            "fileSystemPath:16 Kotlin Path.resolve",
            "fileSystemPath:16 Kotlin Files.readString",
            "requestUrl:17 Kotlin RestTemplate.getForObject"
        ]
    );
}

#[test]
fn clears_an_operand_that_constants_fix() {
    let java_text = r#"package com.acme.orders;

import java.io.File;
import java.io.FileReader;
import java.net.URI;
import java.net.http.HttpRequest;
import java.nio.file.Files;
import java.nio.file.Path;

public class Templates {
    private static final String HOST = "https://orders.internal";
    private static final Path FOLDER = Path.of("/var/templates");
    private static final Path SLIP = FOLDER.resolve("slip.txt");

    void read(String name, Path folder) throws Exception {
        Files.readString(SLIP);
        Files.readString(Path.of("slip.txt"));
        new FileReader(new File("slip.txt"));
        HttpRequest.newBuilder(URI.create(HOST + "/status"));
        Files.readString(FOLDER.resolve(name));
        Files.readString(folder.resolve("slip.txt"));
        new FileReader(new File(name));
        HttpRequest.newBuilder(URI.create(HOST + "/" + name));
    }
}
"#;
    let java_path = "src/main/java/com/acme/orders/Templates.java";
    let read_result = read_files("security", &[(java_path, java_text)]);
    assert_eq!(
        list_checks(&read_result, java_path),
        [
            "fileSystemPath:20 Java Path.resolve",
            "fileSystemPath:20 Java Files.readString",
            "fileSystemPath:21 Java Files.readString",
            "fileSystemPath:22 Java File",
            "fileSystemPath:22 Java FileReader",
            "requestUrl:23 Java URI.create",
            "requestUrl:23 Java HttpRequest.newBuilder"
        ]
    );
}

#[test]
fn finds_the_other_operations_with_a_value() {
    let body_text = r#"        new ProcessBuilder("sh", "-c", name).start();
        Runtime.getRuntime().exec(name);
        Paths.get(name);
        new java.io.File(name);
        webClient.get().uri(name);
        engine.eval(name);
        response.getWriter().write(name);"#;
    assert_eq!(
        list_java_checks(body_text),
        [
            "shellCommand:26 Java ProcessBuilder",
            "shellCommand:27 Java Runtime.getRuntime.exec",
            "fileSystemPath:28 Java Paths.get",
            "fileSystemPath:29 Java File",
            "requestUrl:30 Java WebClient.get.uri",
            "dynamicCode:31 Java ScriptEngine.eval",
            "rawHtml:32 Java HttpServletResponse.getWriter.write"
        ]
    );

    // the same operations with literal operands
    let literal_text = r#"        new ProcessBuilder("sh", "-c", "ls").start();
        Runtime.getRuntime().exec("ls");
        Paths.get("orders.csv");
        new java.io.File("orders.csv");
        webClient.get().uri("https://orders.example/{id}", name);
        engine.eval("1 + 1");
        response.getWriter().write("<p>done</p>");"#;
    assert!(list_java_checks(literal_text).is_empty());
}

#[test]
fn reads_no_performance_candidate_in_a_security_read() {
    let body_text = "        for (String key : values.keySet()) {\n            statement.executeQuery(\"select 1\");\n            Thread.sleep(5);\n        }";
    assert!(list_java_checks(body_text).is_empty());
}
