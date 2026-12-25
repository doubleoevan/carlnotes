//! Checks which stored values of an app a Security read of C# finds.

use crate::marked_checks::assert_marked;

/// Declares a row, a class and an interface that load it, and a service with a fixed text.
const STORE_TEXT: &str = "namespace Clinic;

public class Visit { public int Id { get; set; } public string Note { get; set; } public string Site { get; set; } }

public class VisitStore
{
    public static Visit Load(int id) => throw new NotSupportedException();

    public Visit Find(int id) => throw new NotSupportedException();

    public Task<Visit> FindAsync(int id) => throw new NotSupportedException();

    public List<Visit> FindAll() => throw new NotSupportedException();
}

public interface IVisitStore { Visit Find(int id); }

public interface ITexts { string Read(string key); }

public class Badge { public string Html { get; set; } }

public static class Badges { public static Badge Make(string name) => new Badge { Html = name }; }

public class Services { public T Get<T>() => throw new NotSupportedException(); }
";

/// Reads one file beside the store and compares the checks of each line with its comment.
fn assert_lines(source_text: &str) {
    let source_files = [("src/Store.cs", STORE_TEXT), ("src/Pages.cs", source_text)];
    assert_marked("security", "src/Pages.cs", &source_files);
}

#[test]
fn finds_a_text_of_an_object_that_the_app_loads() {
    assert_lines(
        r#"
using Microsoft.AspNetCore.Html;

namespace Clinic;

public class Pages
{
    private readonly VisitStore _store = new();

    async Task Show(int id, IVisitStore visits)
    {
        new HtmlString(_store.Find(id).Note); // rawHtml
        new HtmlString(new VisitStore().Find(id).Note); // rawHtml
        new HtmlString(VisitStore.Load(id).Note); // rawHtml
        new HtmlString(visits.Find(id).Note); // rawHtml
        var visit = await _store.FindAsync(id);
        new HtmlString("<b>" + visit.Note + "</b>"); // rawHtml
        new HtmlString("<b>" + visit.Id + "</b>");
        foreach (var other in _store.FindAll())
        {
            File.Delete(Path.Combine("notes", other.Note)); // fileSystemPath
        }
    }
}
"#,
    );
}

#[test]
fn leaves_a_service_and_an_object_of_literals() {
    assert_lines(
        r#"
using Microsoft.AspNetCore.Html;

namespace Clinic;

public class Pages
{
    private readonly Services _services = new();

    void Show()
    {
        new HtmlString(_services.Get<ITexts>().Read("title"));
        new HtmlString(Badges.Make("home").Html);
        var visit = new Visit { Note = "fixed" };
        new HtmlString(visit.Note);
    }
}
"#,
    );
}

#[test]
fn finds_a_host_that_a_row_names() {
    assert_lines(
        r#"
namespace Clinic;

public class Hooks(HttpClient client, IConfiguration configuration)
{
    private readonly VisitStore _store = new();

    async Task Send(int id, Visit given)
    {
        var visit = _store.Find(id);
        await client.GetStringAsync(visit.Site); // requestUrl
        await client.GetStringAsync(visit.Site + "/visits/" + id); // requestUrl
        await client.GetStringAsync($"https://example.com/{visit.Note}");
        await client.GetStringAsync(given.Site + "/visits/" + id);
        await client.GetStringAsync(configuration["Visits:Url"] + "/visits/" + id);
    }
}
"#,
    );
}

#[test]
fn finds_a_text_that_a_call_writes_into_a_name() {
    assert_lines(
        r#"
using Microsoft.AspNetCore.Html;

namespace Clinic;

public static class Mails
{
    public static bool Send(string subject, out string answer) => throw new NotSupportedException();

    public static bool Count(string subject, out int count) => throw new NotSupportedException();
}

public class Pages
{
    private static readonly Dictionary<string, string> Labels = new() { ["open"] = "Open" };

    private readonly Dictionary<string, string> _notes;

    void Show(string name)
    {
        Mails.Send("Hello", out string answer);
        new HtmlString(answer); // rawHtml
        Mails.Send("Hello", out var reply);
        new HtmlString("<b>" + reply + "</b>"); // rawHtml
        Mails.Count("Hello", out int count);
        new HtmlString("<b>" + count + "</b>");
        _notes.TryGetValue(name, out string note);
        new HtmlString(note); // rawHtml
        Labels.TryGetValue(name, out string label);
        new HtmlString(label);
        Labels.TryGetValue(name, out var other);
        new HtmlString(other);
    }
}
"#,
    );
}
