//! Checks the C# candidates for a call that blocks a thread that serves requests, and for a client that each call
//! creates anew.

use crate::marked_checks::assert_marked;

/// Names the file that the tests read.
const SOURCE_PATH: &str = "src/Visits.cs";

/// Holds the usings of every file.
const USINGS_TEXT: &str = "using Microsoft.AspNetCore.Mvc;\nusing Microsoft.AspNetCore.Mvc.RazorPages;\nusing Microsoft.AspNetCore.SignalR;\nusing MediatR;\n\nnamespace Acme.Clinic;\n\n";

/// Checks the marks of the types of a file.
fn assert_types(types_text: &str) {
    let source_text = format!("{USINGS_TEXT}{types_text}\n");
    assert_marked("performance", SOURCE_PATH, &[(SOURCE_PATH, &source_text)]);
}

/// Checks the marks of the methods of a class. The file declares the interface `IVisits` before the class.
fn assert_methods(class_start: &str, methods_text: &str) {
    assert_types(&format!(
        "public interface IVisits {{ Task<int> CountAsync(); Task SaveAsync(); }}\n\n{class_start}\n{{\n{methods_text}\n}}"
    ));
}

#[test]
fn finds_each_call_that_blocks_an_action() {
    assert_methods(
        "public class VisitsController(IVisits visits) : ControllerBase",
        r"    public int Count()
    {
        visits.SaveAsync().Wait(); // blockingRequest
        visits.SaveAsync().GetAwaiter().GetResult(); // blockingRequest
        visits.CountAsync().ConfigureAwait(false).GetAwaiter().GetResult(); // blockingRequest
        Task.WaitAll(visits.SaveAsync(), visits.SaveAsync()); // blockingRequest
        Task.WaitAny(visits.SaveAsync()); // blockingRequest
        Thread.Sleep(50); // blockingRequest
        var counted = visits.CountAsync();
        return counted.Result; // blockingRequest
    }",
    );
}

#[test]
fn finds_a_blocking_call_in_each_form_of_a_request() {
    let method_text = "    public void Run() { visits.SaveAsync().Wait(); } // blockingRequest";
    for class_start in [
        "[ApiController]\npublic class VisitsApi(IVisits visits)",
        "public class VisitsController(IVisits visits) : Controller",
        "public class VisitsPage(IVisits visits) : PageModel",
        "public class VisitsHub(IVisits visits) : Hub",
        "public class VisitsHub(IVisits visits) : Hub<IVisits>",
        "public class VisitsMenu(IVisits visits) : ViewComponent",
        "public class VisitsLog(IVisits visits) : IMiddleware",
        "public class VisitsQuery(IVisits visits) : IRequestHandler<CountVisits, int>",
        "public abstract class BaseApi : ControllerBase { }\n\npublic class VisitsController(IVisits visits) : BaseApi",
    ] {
        assert_methods(class_start, method_text);
    }

    // an async method shares its thread too, in any class
    assert_methods(
        "public class VisitStore(IVisits visits)",
        r"    public async Task RunAsync() { visits.SaveAsync().Wait(); } // blockingRequest
    public void Run() { visits.SaveAsync().Wait(); }
    public Task StartAsync() => Task.Run(() => visits.SaveAsync().Wait());",
    );

    // a middleware is a plain class with one method for the request
    assert_methods(
        "public class VisitLog(RequestDelegate next, IVisits visits)",
        r"    public Task Invoke(HttpContext context) { visits.SaveAsync().Wait(); return next(context); } // blockingRequest
    public void Clear() { visits.SaveAsync().Wait(); }",
    );
}

#[test]
fn reads_the_handlers_of_a_program() {
    let program_text = r#"using Acme.Clinic;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
var visits = app.Services.GetRequiredService<IVisits>();
visits.SaveAsync().GetAwaiter().GetResult();
Thread.Sleep(50);
app.MapGet("/visits", () => visits.CountAsync().Result); // blockingRequest
app.MapPost("/visits", async () => { visits.SaveAsync().Wait(); }); // blockingRequest
app.Use((context, next) => { Thread.Sleep(50); return next(context); }); // blockingRequest
app.MapGet("/client", () => new HttpClient().GetStringAsync("https://acme.example")); // blockingRequest
app.MapGet("/work", () => Task.Run(() => Thread.Sleep(50)));
app.Run();
"#;
    let model_text =
        "namespace Acme.Clinic;\n\npublic interface IVisits { Task<int> CountAsync(); Task SaveAsync(); }\n";
    let source_files = [("src/Program.cs", program_text), ("src/IVisits.cs", model_text)];
    assert_marked("performance", "src/Program.cs", &source_files);

    // a program with a class starts in its main method
    assert_methods(
        "public static class Program",
        r"    public static async Task Main()
    {
        IVisits visits = null;
        visits.SaveAsync().Wait();
        Thread.Sleep(50);
        using var client = new HttpClient();
    }",
    );
}

#[test]
fn clears_a_task_that_is_done() {
    assert_methods(
        "public class VisitsController(IVisits visits) : ControllerBase",
        r"    public async Task<int> Count()
    {
        var first = visits.CountAsync();
        var second = visits.CountAsync();
        await Task.WhenAll(first, second);
        var third = visits.CountAsync();
        await third;
        var fourth = visits.CountAsync();
        if (fourth.IsCompletedSuccessfully) return fourth.Result;
        var fifth = visits.CountAsync();
        return first.Result + second.Result + third.Result + fifth.Result; // blockingRequest
    }

    public int CountTwice()
    {
        // a check after the wait changes nothing
        var count = visits.CountAsync();
        var result = count.Result; // blockingRequest
        return count.IsCompletedSuccessfully ? result + count.Result : 0;
    }

    public async Task<int> Read(Node node, Node other)
    {
        if (node.Value.IsCompleted) return node.Value.GetAwaiter().GetResult();
        return other.Value.Result; // blockingRequest
    }

    public class Node { public Task<int> Value { get; set; } }",
    );
}

#[test]
fn needs_a_task_before_the_blocking_name() {
    assert_types(
        r"public class Answer { public int Result { get; set; } public void Wait() { } }

public class VisitsController(Answer answer, IUnknown unknown) : ControllerBase
{
    public int Count()
    {
        answer.Wait();
        unknown.Wait();
        return answer.Result + unknown.Result;
    }
}",
    );
}

#[test]
fn finds_a_client_for_each_call() {
    assert_methods(
        "public class VisitClient(IHttpClientFactory factory, HttpClient passed, HttpMessageHandler handler)",
        r"    private static readonly HttpClient Shared = new();
    private readonly HttpClient _client = new HttpClient();
    private HttpClient _late;

    public VisitClient() : this(null, null, null) { _late = new HttpClient(); }

    public async Task Load()
    {
        using var client = new HttpClient(); // blockingRequest
        using HttpClient other = new(); // blockingRequest
        var handled = new HttpClient(new HttpClientHandler()); // blockingRequest
        var shared = new HttpClient(handler);
        var made = factory.CreateClient();
        _late ??= new HttpClient();
        await Shared.GetStringAsync(passed.BaseAddress);
    }",
    );

    // the constructor of a controller runs for each request
    assert_methods(
        "public class VisitsController : ControllerBase",
        "    private readonly HttpClient _client;\n    public VisitsController() { _client = new HttpClient(); } // blockingRequest",
    );

    // a method that adds services runs once
    assert_methods(
        "public static class Services",
        "    public static void AddVisits(this IServiceCollection services) { services.AddSingleton(new HttpClient()); }",
    );
}
