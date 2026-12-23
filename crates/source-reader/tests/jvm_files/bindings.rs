//! Checks the model calls, the worker registrations and the routes, which come from an import and never from a name
//! alone.

use crate::support::{list_checks, read_files};

/// Names the file that calls the model clients.
const ASSISTANT_PATH: &str = "src/main/java/com/acme/ai/Assistant.java";

/// Holds a class that calls each model client once, from line 19 on.
const ASSISTANT_TEXT: &str = r#"package com.acme.ai;

import com.anthropic.client.AnthropicClient;
import com.openai.client.OpenAIClient;
import dev.langchain4j.model.chat.ChatLanguageModel;
import dev.langchain4j.model.chat.ChatModel;
import org.springframework.ai.chat.client.ChatClient;
import software.amazon.awssdk.services.bedrockruntime.BedrockRuntimeClient;

public class Assistant {
    private ChatClient chatClient;
    private ChatLanguageModel languageModel;
    private ChatModel chatModel;
    private OpenAIClient openAi;
    private AnthropicClient anthropic;
    private BedrockRuntimeClient bedrock;

    void ask(Object request) {
        chatClient.prompt().user("hi").call();
        languageModel.generate("hi");
        chatModel.chat("hi");
        openAi.chat().completions().create(request);
        anthropic.messages().create(request);
        bedrock.converse(request);
        openAi.files().create(request);
    }
}
"#;

/// Names the file that registers workers.
const JOBS_PATH: &str = "src/main/java/com/acme/jobs/Jobs.java";

/// Holds a class that registers a schedule, a listener and a Temporal worker.
const JOBS_TEXT: &str = r#"package com.acme.jobs;

import io.temporal.worker.Worker;
import io.temporal.worker.WorkerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.scheduling.annotation.Scheduled;

public class Jobs {
    @Scheduled(fixedDelayString = "PT5M")
    void sweep() {}

    @KafkaListener(topics = "orders")
    void onOrder(String message) {}

    void start(WorkerFactory factory) {
        Worker worker = factory.newWorker("orders-queue");
        worker.registerWorkflowImplementationTypes(OrderWorkflowImpl.class);
    }
}
"#;

#[test]
fn finds_a_call_of_each_model_client() {
    let read_result = read_files("performance", &[(ASSISTANT_PATH, ASSISTANT_TEXT)]);
    assert_eq!(
        list_checks(&read_result, ASSISTANT_PATH),
        [
            "modelCall:19 Java ChatClient.prompt.user.call",
            "modelCall:20 Java ChatLanguageModel.generate",
            "modelCall:21 Java ChatModel.chat",
            "modelCall:22 Java OpenAIClient.chat.completions.create",
            "modelCall:23 Java AnthropicClient.messages.create",
            "modelCall:24 Java BedrockRuntimeClient.converse"
        ]
    );
}

#[test]
fn finds_each_worker_registration() {
    let read_result = read_files("performance", &[(JOBS_PATH, JOBS_TEXT)]);
    assert_eq!(
        list_checks(&read_result, JOBS_PATH),
        [
            "workerQueue:9 Java @Scheduled PT5M",
            "workerQueue:12 Java @KafkaListener orders",
            "workerQueue:16 Java WorkerFactory.newWorker",
            "workerQueue:17 Java Worker.registerWorkflowImplementationTypes"
        ]
    );
    assert_eq!(read_result.file_readings[0].source_file.jobs, [9, 12, 16, 17]);
}

#[test]
fn leaves_a_type_of_the_same_name_from_another_package() {
    let assistant_text = ASSISTANT_TEXT
        .replace(
            "org.springframework.ai.chat.client.ChatClient",
            "com.acme.chat.ChatClient",
        )
        .replace("dev.langchain4j.model.chat.ChatModel", "com.acme.chat.ChatModel")
        .replace("com.openai.client.OpenAIClient", "com.acme.chat.OpenAIClient");
    let jobs_text = JOBS_TEXT
        .replace(
            "org.springframework.scheduling.annotation.Scheduled",
            "com.acme.cron.Scheduled",
        )
        .replace("io.temporal.worker.WorkerFactory", "com.acme.cron.WorkerFactory");
    let source_files = [
        (ASSISTANT_PATH, assistant_text.as_str()),
        (JOBS_PATH, jobs_text.as_str()),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_checks(&read_result, ASSISTANT_PATH),
        [
            "modelCall:20 Java ChatLanguageModel.generate",
            "modelCall:23 Java AnthropicClient.messages.create",
            "modelCall:24 Java BedrockRuntimeClient.converse"
        ]
    );
    assert_eq!(
        list_checks(&read_result, JOBS_PATH),
        [
            "workerQueue:12 Java @KafkaListener orders",
            "workerQueue:17 Java Worker.registerWorkflowImplementationTypes"
        ]
    );
}

#[test]
fn lists_a_route_only_for_an_imported_annotation() {
    let controller_path = "src/main/java/com/acme/web/OrderController.java";
    let controller_text = r#"package com.acme.web;

import com.acme.http.PostMapping;
import org.springframework.web.bind.annotation.GetMapping;

public class OrderController {
    @GetMapping("/orders")
    String listOrders() { return ""; }

    @PostMapping("/orders")
    String addOrder() { return ""; }
}
"#;
    let read_result = read_files("performance", &[(controller_path, controller_text)]);
    assert_eq!(read_result.file_readings[0].source_file.routes, [7]);
}

#[test]
fn lists_a_kotlin_route_only_for_a_call_of_the_imported_function() {
    let routes_path = "src/main/kotlin/com/acme/web/OrderRoutes.kt";
    let routes_text = r#"package com.acme.web

import com.acme.orders.OrderStore
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get

fun Route.orders(store: OrderStore, texts: Map<String, String>) {
    get("/orders") {
        call.respond(texts.get("orders"))
    }
    delete("/orders/{id}") {
        store.delete(call.parameters["id"])
    }
}
"#;
    let read_result = read_files("performance", &[(routes_path, routes_text)]);
    assert_eq!(read_result.file_readings[0].source_file.routes, [9, 12]);
}

#[test]
fn finds_the_bindings_in_kotlin() {
    let worker_path = "src/main/kotlin/com/acme/jobs/Worker.kt";
    let worker_text = r#"package com.acme.jobs

import org.springframework.ai.chat.model.ChatModel
import org.springframework.amqp.rabbit.annotation.RabbitListener
import org.springframework.stereotype.Component

@Component
class Summaries(private val chatModel: ChatModel) {
    @RabbitListener(queues = ["summaries"])
    fun summarize(text: String): String {
        return chatModel.call(text)
    }
}
"#;
    let read_result = read_files("performance", &[(worker_path, worker_text)]);
    assert_eq!(
        list_checks(&read_result, worker_path),
        [
            "workerQueue:9 Kotlin @RabbitListener summaries",
            "modelCall:11 Kotlin ChatModel.call"
        ]
    );
}
