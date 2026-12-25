//! Checks the Java and Kotlin candidates for a blocking call where the thread must stay free, and for work started for
//! each element with no limit.

use crate::support::{list_checks, read_files};

/// Names the Java file that the tests read.
const JAVA_PATH: &str = "src/main/java/com/acme/orders/Handler.java";

/// Names the Kotlin file that the tests read.
const KOTLIN_PATH: &str = "src/main/kotlin/com/acme/orders/Loader.kt";

/// Starts a Java class whose methods the tests write. The methods start on line 16.
const JAVA_START: &str = r"package com.acme.orders;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestTemplate;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

public class Handler {
    private RestTemplate restTemplate;
    private JdbcTemplate jdbcTemplate;
";

/// Starts a Kotlin file whose declarations the tests write. The declarations start on line 17.
const KOTLIN_START: &str = r"package com.acme.orders

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
";

/// Lists the candidates of Java methods. The first method starts on line 16.
fn list_java_checks(methods_text: &str) -> Vec<String> {
    let source_text = format!("{JAVA_START}{methods_text}\n}}\n");
    list_checks(&read_files("performance", &[(JAVA_PATH, &source_text)]), JAVA_PATH)
}

/// Lists the candidates of Kotlin declarations. The first declaration starts on line 17.
fn list_kotlin_checks(declarations_text: &str) -> Vec<String> {
    let source_text = format!("{KOTLIN_START}{declarations_text}\n");
    list_checks(&read_files("performance", &[(KOTLIN_PATH, &source_text)]), KOTLIN_PATH)
}

#[test]
fn finds_a_blocking_call_in_a_reactive_function() {
    let methods_text = r#"    public Mono<String> handle(Mono<String> other) throws Exception {
        other.block();
        Thread.sleep(5);
        restTemplate.getForObject("http://orders", String.class);
        jdbcTemplate.queryForList("select 1");
        return Mono.empty();
    }

    public String read(Mono<String> other) throws Exception {
        Thread.sleep(5);
        restTemplate.getForObject("http://orders", String.class);
        return other.block();
    }"#;
    assert_eq!(
        list_java_checks(methods_text),
        [
            "blockingRequest:17 Java Mono.block",
            "blockingRequest:18 Java Thread.sleep",
            "blockingRequest:19 Java RestTemplate.getForObject",
            "blockingRequest:20 Java JdbcTemplate.queryForList"
        ]
    );
}

#[test]
fn finds_a_blocking_call_in_a_coroutine_function() {
    let declarations_text = r"suspend fun load(file: java.io.File): String {
    Thread.sleep(5)
    return file.readText()
}

fun rows(): Flow<Int> = flow {
    Thread.sleep(5)
    emit(1)
}

fun publish(): java.util.concurrent.Flow.Publisher<Int>? {
    Thread.sleep(5)
    return null
}";
    assert_eq!(
        list_kotlin_checks(declarations_text),
        [
            "blockingRequest:18 Kotlin Thread.sleep",
            "blockingRequest:19 Kotlin File.readText",
            "blockingRequest:23 Kotlin Thread.sleep"
        ]
    );
}

#[test]
fn clears_a_blocking_call_moved_off_the_thread() {
    let declarations_text = r"class Loader(private val ioDispatcher: CoroutineDispatcher, private val otherScope: CoroutineScope) {
    suspend fun load() {
        withContext(Dispatchers.IO) { Thread.sleep(5) }
        withContext(ioDispatcher) { Thread.sleep(5) }
        coroutineScope {
            launch(Dispatchers.IO) { Thread.sleep(5) }
            async(Dispatchers.IO) { Thread.sleep(5) }
        }
        withContext(Dispatchers.IO) { coroutineScope { launch { Thread.sleep(5) } } }
        withContext(Dispatchers.IO) { this.launch { Thread.sleep(5) } }
        runInterruptible { Thread.sleep(5) }
    }

    fun rows(): Flow<Int> = flow {
        Thread.sleep(5)
        emit(1)
    }.flowOn(Dispatchers.IO)

    suspend fun wait() {
        withContext(Dispatchers.Default) { Thread.sleep(5) }
        withContext(Dispatchers.Default) { launch { Thread.sleep(5) } }
        withContext(Dispatchers.IO) { otherScope.launch { Thread.sleep(5) } }
    }
}";
    assert_eq!(
        list_kotlin_checks(declarations_text),
        [
            "blockingRequest:36 Kotlin Thread.sleep",
            "blockingRequest:37 Kotlin Thread.sleep",
            "blockingRequest:38 Kotlin Thread.sleep"
        ]
    );

    // a callable that subscribes on the pool for blocking work
    let methods_text = r"    public Mono<Integer> handle() {
        return Mono.fromCallable(() -> { Thread.sleep(5); return 1; }).subscribeOn(Schedulers.boundedElastic());
    }

    public Mono<Integer> read() {
        return Mono.fromCallable(() -> { Thread.sleep(5); return 1; });
    }";
    assert_eq!(list_java_checks(methods_text), ["blockingRequest:21 Java Thread.sleep"]);
}

#[test]
fn finds_work_started_for_each_element_with_no_limit() {
    let methods_text = r"    void run(List<Long> ids) {
        ExecutorService cachedPool = Executors.newCachedThreadPool();
        ExecutorService virtualPool = Executors.newVirtualThreadPerTaskExecutor();
        for (Long id : ids) {
            CompletableFuture.supplyAsync(() -> id);
            cachedPool.submit(() -> id);
            virtualPool.submit(() -> id);
            CompletableFuture.supplyAsync(() -> id, cachedPool);
        }
    }";
    assert_eq!(
        list_java_checks(methods_text),
        [
            "unboundedRead:20 Java CompletableFuture.supplyAsync on the shared pool, where the calls queue without limit",
            "unboundedRead:21 Java ExecutorService.submit",
            "unboundedRead:22 Java ExecutorService.submit",
            "unboundedRead:23 Java CompletableFuture.supplyAsync"
        ]
    );

    // a dispatcher with limited parallelism limits the running coroutines and never the suspended ones
    let declarations_text = r"suspend fun load(ids: List<Long>) = coroutineScope {
    val dispatcher = Dispatchers.IO.limitedParallelism(4)
    ids.map { id -> async(dispatcher) { id } }.awaitAll()
    ids.forEach { id -> launch { id } }
}";
    assert_eq!(
        list_kotlin_checks(declarations_text),
        ["unboundedRead:19 Kotlin async", "unboundedRead:20 Kotlin launch"]
    );
}

#[test]
fn clears_work_with_a_real_limit() {
    let methods_text = r"    void run(List<Long> ids, Semaphore permits) throws Exception {
        ExecutorService fixedPool = Executors.newFixedThreadPool(8);
        for (Long id : ids) {
            CompletableFuture.supplyAsync(() -> id, fixedPool);
            fixedPool.submit(() -> id);
        }
        for (Long id : ids) {
            permits.acquire();
            CompletableFuture.supplyAsync(() -> id);
        }
        for (Long id : List.of(1L, 2L)) {
            CompletableFuture.supplyAsync(() -> id);
        }
    }";
    assert!(list_java_checks(methods_text).is_empty());

    // each chunk finishes before the next one starts
    let chunked_text = r"suspend fun load(ids: List<Long>, permits: Semaphore) = coroutineScope {
    for (chunk in ids.chunked(10)) {
        chunk.map { id -> async { id } }.awaitAll()
    }
    ids.map { id -> async { permits.withPermit { id } } }.awaitAll()
}";
    assert!(list_kotlin_checks(chunked_text).is_empty());

    // every chunk starts before any is awaited
    let started_text = r"suspend fun load(ids: List<Long>) = coroutineScope {
    val jobs = ids.chunked(10).flatMap { chunk -> chunk.map { id -> async { id } } }
    jobs.awaitAll()
}";
    assert_eq!(list_kotlin_checks(started_text), ["unboundedRead:18 Kotlin async"]);
}

#[test]
fn reads_a_semaphore_of_the_companion() {
    let declarations_text = r"class Loader(private val client: Client) {
    suspend fun load(ids: List<Long>) = coroutineScope {
        ids.map { id -> async { permits.withPermit { client.read(id) } } }.awaitAll()
    }

    suspend fun loadAll(ids: List<Long>) = coroutineScope {
        ids.map { id -> async { client.read(id) } }.awaitAll()
    }

    private companion object {
        val permits = Semaphore(8)
    }
}";
    assert_eq!(
        list_kotlin_checks(declarations_text),
        ["unboundedRead:23 Kotlin Loader.async"]
    );
}
