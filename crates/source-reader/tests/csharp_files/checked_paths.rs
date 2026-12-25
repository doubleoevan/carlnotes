//! Checks which paths a Security read of C# finds.

use crate::marked_checks::assert_security_lines;

#[test]
fn finds_a_path_with_a_value_in_it() {
    assert_security_lines(
        r#"
public static class Places { public const string Folder = "reports"; }

public class Files(IWebHostEnvironment environment, IConfiguration configuration)
{
    private readonly string _root = Path.Combine("data", "files");

    void Read(string name, string folder, int id)
    {
        File.ReadAllText(name); // fileSystemPath
        File.ReadAllText(Path.Combine(environment.ContentRootPath, name)); // fileSystemPath
        File.ReadAllText($"data/{name}.txt"); // fileSystemPath
        new FileStream(Path.Combine(_root, name), FileMode.Open); // fileSystemPath
        new StreamReader("data/" + name); // fileSystemPath
        File.Copy("data/a.txt", name); // fileSystemPath
        Directory.CreateDirectory(folder); // fileSystemPath
    }

    void ReadFixed(string name, string folder, int id, Stream stream, byte[] content)
    {
        File.ReadAllText("README.md");
        File.ReadAllText(Path.Combine(environment.ContentRootPath, "data", Places.Folder));
        File.ReadAllText(Path.Combine(configuration["Files:Root"], "visits.txt"));
        File.ReadAllText(Path.Combine(_root, id + ".txt"));
        new StreamReader(stream);
        File.WriteAllBytes("data/visits.bin", content);
        File.ReadAllText(Path.Combine(_root, Path.GetFileName(name)));
    }
}
"#,
    );
}

#[test]
fn leaves_a_fixed_file_in_a_folder_that_can_change() {
    assert_security_lines(
        r#"
public class Files
{
    void Read(string folder, string name)
    {
        File.ReadAllText(Path.Combine(folder, "settings.json"));
        File.ReadAllText(folder + "/settings.json");
        File.ReadAllText(Path.Combine(folder, name, "settings.json")); // fileSystemPath
        File.ReadAllText(folder + ".json"); // fileSystemPath
    }
}
"#,
    );
}

#[test]
fn trusts_a_path_that_a_service_of_the_app_gives() {
    assert_security_lines(
        r#"
public interface IPlaces { string Root { get; } string GetFolder(string name); }

public interface IStore { Visit Find(int id); }

public class Visit { public string FilePath { get; set; } }

public class Files(IPlaces places, IStore store)
{
    private readonly IPlaces _places = places;
    private readonly string _root;

    public Files(IPlaces places, string root) : this(places, (IStore)null)
    {
        _root = Path.Combine(places.Root, "visits");
        Directory.CreateDirectory(_root);
        Directory.CreateDirectory(root); // fileSystemPath
    }

    void Read(string name, IPlaces other)
    {
        Directory.CreateDirectory(_places.Root);
        File.Delete(_places.GetFolder("visits"));
        File.Delete(_places.GetFolder(name)); // fileSystemPath
        File.Delete(Path.Combine(_places.Root, name)); // fileSystemPath
        File.Delete(store.Find(1).FilePath); // fileSystemPath
        File.Delete(other.Root); // fileSystemPath
    }
}
"#,
    );
}

#[test]
fn finds_the_name_that_a_visitor_gives_a_file() {
    assert_security_lines(
        r#"
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.AspNetCore.Http;

public class Uploads
{
    void Save(IFormFile file, IBrowserFile browserFile, string name)
    {
        File.Create(Path.Combine("uploads", file.FileName)); // fileSystemPath(request)
        File.Create(Path.Combine("uploads", Path.GetFileName(file.FileName))); // fileSystemPath(request)
        File.Create(Path.Combine("uploads", browserFile.Name)); // fileSystemPath(request)
        File.Create(Path.Combine("uploads", Guid.NewGuid() + ".png"));
        File.Create(Path.Combine("uploads", Path.GetFileName(name)));
    }
}
"#,
    );
}

#[test]
fn finds_the_names_in_an_archive() {
    assert_security_lines(
        r#"
using System.Formats.Tar;
using System.IO.Compression;

public class Archives
{
    void Unzip(string folder)
    {
        using var archive = ZipFile.OpenRead("data/visits.zip");
        foreach (var entry in archive.Entries)
        {
            var path = Path.Combine(folder, entry.FullName);
            entry.ExtractToFile(path, overwrite: true); // fileSystemPath
        }
    }

    async Task Untar(Stream stream, string folder, CancellationToken cancellationToken)
    {
        await using var reader = new TarReader(stream);
        while (await reader.GetNextEntryAsync(cancellationToken: cancellationToken) is { } entry)
        {
            await entry.ExtractToFileAsync(Path.Combine(folder, entry.Name), true, cancellationToken); // fileSystemPath
        }
    }
}
"#,
    );
}

#[test]
fn gives_a_path_one_line_where_the_code_uses_it_first() {
    assert_security_lines(
        r#"
public class Files
{
    void Read(string name)
    {
        var file = new FileInfo(name); // fileSystemPath
        using var stream = new FileStream(file.FullName, FileMode.Open);
        using var reader = new StreamReader(stream);
    }
}
"#,
    );
}

#[test]
fn finds_a_file_that_an_older_page_saves_or_sends() {
    assert_security_lines(
        r#"
using System.Web;
using System.Web.UI;
using System.Web.UI.WebControls;

public class UploadPage : Page
{
    protected FileUpload Upload;
    protected TextBox Name;

    protected void Save(object sender, EventArgs arguments)
    {
        Upload.SaveAs(Server.MapPath("~/uploads/") + Upload.FileName); // fileSystemPath(request)
        Upload.PostedFile.SaveAs(Server.MapPath("~/uploads/" + Upload.FileName)); // fileSystemPath(request)
        Response.TransmitFile(Request["file"]); // fileSystemPath(request)
        Response.WriteFile(Name.Text); // fileSystemPath(request)
        Response.TransmitFile(Server.MapPath("~/files/guide.pdf"));
    }
}
"#,
    );
}

#[test]
fn finds_a_path_of_an_interface_and_of_an_image() {
    assert_security_lines(
        r#"
using System.IO.Abstractions;
using System.Xml;
using SixLabors.ImageSharp;

public class Files(IFileSystem files)
{
    void Read(string name, byte[] content, Stream stream)
    {
        files.File.ReadAllText(name); // fileSystemPath
        files.Directory.CreateDirectory(files.Path.Combine("data", name)); // fileSystemPath
        files.FileInfo.New(name); // fileSystemPath
        using var image = Image.Load(name); // fileSystemPath
        image.SaveAsPng("data/" + name); // fileSystemPath
        new XmlTextReader(name); // fileSystemPath
    }

    void ReadFixed(string name, byte[] content, Stream stream)
    {
        files.File.ReadAllText("README.md");
        files.File.ReadAllText(files.Path.Combine("data", "visits.txt"));
        using var image = Image.Load(content);
        using var other = Image.Load(new MemoryStream(content).ToArray());
        image.SaveAsPng(stream);
        new XmlTextReader(name, XmlNodeType.Document, null);
    }
}
"#,
    );
}

#[test]
fn finds_a_path_of_a_library_that_replaces_the_file_classes() {
    assert_security_lines(
        r#"
namespace Acme.Files
{
    using System.IO;

    using Directory = SchwabenCode.QuickIO.QuickIODirectory;
    using File = Alphaleonis.Win32.Filesystem.File;

    public class Files
    {
        void Save(string name, string text)
        {
            File.WriteAllText(name, text); // fileSystemPath
            File.Copy("data/a.txt", "data/" + name); // fileSystemPath
            File.Exists(name);
        }

        void Clear(string folder)
        {
            Directory.Delete(folder); // fileSystemPath
        }
    }
}
"#,
    );
}

#[test]
fn leaves_a_file_name_that_the_code_cleans_first() {
    assert_security_lines(
        r#"
public class Files
{
    void Read(string name)
    {
        File.ReadAllText(Path.Combine("data", string.Join("_", name.Split(Path.GetInvalidFileNameChars()))));
        File.ReadAllText(Path.Combine("data", string.Concat(name.Split(Path.GetInvalidFileNameChars())) + ".txt"));
        File.ReadAllText(Path.Combine("data", SanitizeFileName(name) + ".txt"));
        File.ReadAllText(Path.Combine("data", Slugify(name) + ".txt"));

        // a slash is no sign that this list holds
        File.ReadAllText(Path.Combine("data", string.Concat(name.Split(Path.GetInvalidPathChars())))); // fileSystemPath
        File.ReadAllText(Path.Combine("data", string.Concat(name.Split(',')))); // fileSystemPath
    }

    private static string SanitizeFileName(string name) => Regex.Replace(name, "[^a-z]", "");
    private static string Slugify(string name) => Regex.Replace(name, "[^a-z]", "-");
}
"#,
    );
}

#[test]
fn finds_a_path_that_a_query_string_or_a_header_names() {
    assert_security_lines(
        r#"
using Microsoft.AspNetCore.Mvc;

public class FilesController : ControllerBase
{
    [HttpGet]
    public void Show()
    {
        new StreamReader(Request.Query["file"]); // fileSystemPath(request)
        new StreamReader(Request.Headers["X-File"].ToString()); // fileSystemPath(request)
        new StreamReader(Request.Body);
        new StreamReader(Request.Form.Files[0].OpenReadStream());
    }
}
"#,
    );
}

#[test]
fn marks_the_argument_of_a_route_and_not_its_service() {
    assert_security_lines(
        r#"
using Microsoft.AspNetCore.Builder;

public interface IStore { Visit Find(string id); }

public class Visit { public string FilePath { get; set; } }

public static class Routes
{
    public static void AddRoutes(WebApplication app)
    {
        app.MapGet("/files/{id}", (string id) => File.ReadAllText(id)); // fileSystemPath(request)
        app.MapGet("/visits", (IStore store) => File.ReadAllText(store.Find("today").FilePath)); // fileSystemPath
        app.MapDelete("/files/{id}", Remove);
    }

    private static void Remove(string id) => File.Delete(id); // fileSystemPath(request)
}
"#,
    );
}
