//! Checks the C# candidates for a call to a model and for a registered worker.

use crate::marked_checks::assert_marked;

/// Names the file that the tests read.
const SOURCE_PATH: &str = "src/Assistant.cs";

/// Checks the marks of a method's body in a class that gets its clients through the constructor.
fn assert_body(using_names: &[&str], constructor_text: &str, body_text: &str) {
    // write the usings of the file
    let usings_text: String = using_names
        .iter()
        .map(|using_name| format!("using {using_name};\n"))
        .collect();

    // write the class around the body
    let source_text = format!(
        "{usings_text}\nnamespace Acme.Clinic;\n\npublic class Assistant({constructor_text})\n{{\n    public async Task Run(string text)\n    {{\n{body_text}\n    }}\n}}\n"
    );
    assert_marked("performance", SOURCE_PATH, &[(SOURCE_PATH, &source_text)]);
}

#[test]
fn finds_a_call_of_each_openai_client() {
    let client_namespaces = [
        "OpenAI",
        "OpenAI.Audio",
        "OpenAI.Chat",
        "OpenAI.Embeddings",
        "OpenAI.Images",
        "OpenAI.Responses",
    ];
    assert_body(
        &client_namespaces,
        "ChatClient chat, ResponsesClient responses, EmbeddingClient embeddings, ImageClient images, AudioClient audio, OpenAIClient openAi",
        r#"        await chat.CompleteChatAsync(text); // modelCall
        chat.CompleteChat(text); // modelCall
        await foreach (var part in chat.CompleteChatStreamingAsync(text)) { } // modelCall
        await responses.CreateResponseAsync(text); // modelCall
        await embeddings.GenerateEmbeddingAsync(text); // modelCall
        await images.GenerateImageAsync(text); // modelCall
        await audio.TranscribeAudioAsync("visit.mp3"); // modelCall
        await openAi.GetChatClient("gpt-5").CompleteChatAsync(text); // modelCall
        var created = new ChatClient("gpt-5", "key");
        await created.CompleteChatAsync(text); // modelCall
        var fetched = openAi.GetChatClient("gpt-5");"#,
    );
    assert_body(
        &["Azure.AI.OpenAI", "Azure.Identity"],
        "AzureOpenAIClient azure",
        r#"        await azure.GetChatClient("gpt-5").CompleteChatAsync(text); // modelCall
        var client = new AzureOpenAIClient(new Uri("https://acme.example"), new DefaultAzureCredential());
        await client.GetEmbeddingClient("small").GenerateEmbeddingAsync(text); // modelCall"#,
    );
}

#[test]
fn finds_a_call_of_semantic_kernel() {
    assert_body(
        &["Microsoft.SemanticKernel", "Microsoft.SemanticKernel.ChatCompletion"],
        "Kernel kernel, IChatCompletionService chat, KernelFunction function",
        r#"        await kernel.InvokePromptAsync(text); // modelCall
        await kernel.InvokeAsync(function); // modelCall
        await function.InvokeAsync(kernel); // modelCall
        await chat.GetChatMessageContentAsync(text); // modelCall
        await foreach (var part in chat.GetStreamingChatMessageContentsAsync(text)) { } // modelCall
        await kernel.GetRequiredService<IChatCompletionService>().GetChatMessageContentsAsync(text); // modelCall
        var built = Kernel.CreateBuilder().AddOpenAIChatCompletion("gpt-5", "key").Build();
        await built.InvokePromptAsync(text); // modelCall
        kernel.ImportPluginFromType<Assistant>();"#,
    );
}

#[test]
fn finds_a_call_of_the_other_clients() {
    assert_body(
        &[
            "Microsoft.Extensions.AI",
            "Microsoft.Agents.AI",
            "Anthropic",
            "Amazon.BedrockRuntime",
            "Google.GenAI",
        ],
        "IChatClient chat, IEmbeddingGenerator<string, Embedding<float>> generator, AIAgent agent, AnthropicClient claude, IAmazonBedrockRuntime bedrock, Client gemini",
        r#"        await chat.GetResponseAsync(text); // modelCall
        await foreach (var part in chat.GetStreamingResponseAsync(text)) { } // modelCall
        await generator.GenerateAsync([text]); // modelCall
        await agent.RunAsync(text); // modelCall
        await claude.Messages.Create(null); // modelCall
        await bedrock.ConverseAsync(null); // modelCall
        await gemini.Models.GenerateContentAsync("gemini", text); // modelCall
        chat.AsBuilder().Build();
        await claude.Models.List();"#,
    );
}

#[test]
fn needs_the_type_of_a_model_client() {
    let source_text = r"using OpenAI.Embeddings;

namespace Acme.Clinic;

public class ChatClient { public Task CompleteChatAsync(string text) => Task.CompletedTask; }

public class Assistant(ChatClient chat, IStore store)
{
    public async Task Run(string text)
    {
        await chat.CompleteChatAsync(text);
        await store.GetResponseAsync(text);
        await store.InvokePromptAsync(text);
    }
}
";
    assert_marked("performance", SOURCE_PATH, &[(SOURCE_PATH, source_text)]);
}

#[test]
fn finds_each_registered_worker() {
    let program_text = r#"using Hangfire;
using MassTransit;
using Quartz;
using Temporalio.Extensions.Hosting;
using Temporalio.Worker;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHostedService<Reminder>(); // workerQueue
builder.Services.AddHostedTemporalWorker("visits"); // workerQueue
builder.Services.AddHangfire(options => options.UseInMemoryStorage());
builder.Services.AddHangfireServer(); // workerQueue
builder.Services.AddQuartz(); // workerQueue
builder.Services.AddQuartzHostedService(); // workerQueue
builder.Services.AddHealthChecks().AddQuartz();
builder.Services.AddMassTransit(bus =>
{
    bus.AddConsumer<VisitConsumer>(); // workerQueue
    bus.UsingRabbitMq((context, factory) => factory.ReceiveEndpoint("visits", endpoint => { })); // workerQueue
});
builder.Services.AddSingleton<Reminder>();
RecurringJob.AddOrUpdate("remind", () => Console.WriteLine("now"), Cron.Daily); // workerQueue
BackgroundJob.Enqueue(() => Console.WriteLine("now"));
using var server = new BackgroundJobServer(); // workerQueue
using var worker = new TemporalWorker(null, new TemporalWorkerOptions("visits")); // workerQueue

public class Reminder(IRecurringJobManager jobs, IScheduler scheduler, IPublishEndpoint bus) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        jobs.AddOrUpdate("remind", () => Console.WriteLine("now"), Cron.Daily); // workerQueue
        await scheduler.ScheduleJob(null, null); // workerQueue
        await bus.Publish(new object());
    }
}
"#;
    assert_marked("performance", "src/Program.cs", &[("src/Program.cs", program_text)]);
}

#[test]
fn finds_the_triggers_of_azure_functions() {
    let source_text = r#"using Microsoft.Azure.Functions.Worker;
using Microsoft.Azure.Functions.Worker.Extensions.Sql;

namespace Acme.Clinic;

public class Functions
{
    [Function("remind")]
    public void Remind([TimerTrigger("0 * * * *")] TimerInfo timer) { } // workerQueue

    [Function("visit")]
    public void Read(
        [QueueTrigger("visits")] string text) // workerQueue
    { }

    [Function("copy")]
    public void Copy([SqlTrigger("[dbo].[Visits]", "Clinic")] IReadOnlyList<Visit> visits) { } // workerQueue

    [Function("page")]
    public void Show([HttpTrigger(AuthorizationLevel.Anonymous)] HttpRequestData request) { }
}
"#;
    assert_marked("performance", SOURCE_PATH, &[(SOURCE_PATH, source_text)]);

    // an attribute of the same name from elsewhere starts no worker
    let other_text = source_text.replace("Microsoft.Azure.Functions.Worker", "Acme.Jobs");
    let other_text = other_text.replace(" // workerQueue", "");
    assert_marked("performance", SOURCE_PATH, &[(SOURCE_PATH, &other_text)]);
}

#[test]
fn needs_the_namespace_of_a_registration() {
    let program_text = r#"var builder = WebApplication.CreateBuilder(args);
builder.Services.AddQuartz();
builder.Services.AddHangfireServer();
builder.Services.AddHostedService<Reminder>(); // workerQueue
"#;
    assert_marked("performance", "src/Program.cs", &[("src/Program.cs", program_text)]);
}
