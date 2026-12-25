//! Checks which addresses a Security read of C# finds.

use crate::marked_checks::assert_security_lines;

#[test]
fn finds_an_address_whose_host_can_change() {
    assert_security_lines(
        r#"
public class Clients(HttpClient client, IHttpClientFactory clients, IConfiguration configuration)
{
    private const string Host = "https://example.com";

    async Task Read(string url, string name, Uri address)
    {
        await client.GetStringAsync(url); // requestUrl
        await clients.CreateClient().GetAsync(new Uri(url)); // requestUrl
        await client.GetAsync($"https://{name}/visits"); // requestUrl
        await client.GetAsync($"https://{name}.example.com/visits"); // requestUrl
        await client.GetAsync("https://" + name); // requestUrl
        await client.PostAsync(address, null); // requestUrl
        client.BaseAddress = new Uri(url); // requestUrl
        var request = new HttpRequestMessage(HttpMethod.Get, url); // requestUrl
        var other = new HttpRequestMessage { RequestUri = new Uri(url) }; // requestUrl
        await client.SendAsync(request);
    }

    async Task ReadFixedHost(string url, string name, int id)
    {
        await client.GetStringAsync("https://example.com/health");
        await client.GetStringAsync(Host + "/visits/" + name);
        await client.GetStringAsync($"{Host}/visits/{name}");
        await client.GetStringAsync($"https://example.com/visits?name={Uri.EscapeDataString(name)}");
        await client.GetStringAsync(string.Format("https://example.com/visits/{0}", name));
        await client.GetStringAsync($"{configuration["Visits:Url"]}/visits/{name}");
        await client.PostAsJsonAsync("https://example.com/visits", new { url });
    }
}
"#,
    );
}

#[test]
fn finds_an_address_that_goes_through_other_calls_first() {
    assert_security_lines(
        r#"
using Flurl;
using Flurl.Http;

public class Clients(HttpClient client, ICache cache)
{
    async Task Read(string url, string key)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var address))
        {
            await client.GetAsync(address); // requestUrl
        }
        await url.GetStringAsync(); // requestUrl
        await url.AppendPathSegment("visits").WithTimeout(5).GetStringAsync(); // requestUrl
        await Sign(url).GetStringAsync(); // requestUrl
    }

    async Task ReadFixedHost(string url, string key)
    {
        await "https://example.com".AppendPathSegment(key).GetStringAsync();
        await "https://example.com".WithKey(key).GetStringAsync();
        await cache.Open("visits").GetAsync<string>(key);
    }

    private static IFlurlRequest Sign(string address) => address.WithHeader("X-Key", "a");
}

public static class Keys
{
    public static IFlurlRequest WithKey(this string address, string key) => address.WithHeader("X-Key", key);
}
"#,
    );
}

#[test]
fn finds_an_address_that_the_code_builds_in_parts() {
    assert_security_lines(
        r#"
using Microsoft.AspNetCore.Mvc;

public class VisitsController(HttpClient client) : ControllerBase
{
    [HttpGet]
    public async Task Read(string host, string path, int port)
    {
        var builder = new UriBuilder("https://api.example.com/v1");
        builder.Host = host;
        await client.GetStringAsync(builder.Uri); // requestUrl(request)
        await client.GetStringAsync(builder.ToString()); // requestUrl(request)
        await client.GetStringAsync(new UriBuilder("https", host).Uri); // requestUrl(request)
        await client.GetStringAsync(new UriBuilder { Scheme = "https", Host = host }.ToString()); // requestUrl(request)
        await client.GetStringAsync(new Uri(host).AbsoluteUri); // requestUrl(request)
    }

    [HttpGet]
    public async Task ReadFixedHost(string host, string path, int port)
    {
        var builder = new UriBuilder("https://api.example.com/v1");
        builder.Path = path;
        builder.Port = port;
        await client.GetStringAsync(builder.Uri);
        await client.GetStringAsync(builder.ToString());
        await client.GetStringAsync(new UriBuilder("https", "api.example.com") { Path = path }.Uri);
        await client.GetStringAsync(new UriBuilder { Scheme = "https", Host = "api.example.com", Path = path }.ToString());
        await client.GetStringAsync(new Uri("https://api.example.com/" + path).AbsoluteUri);
    }
}
"#,
    );
}

#[test]
fn finds_a_connection_to_a_host_that_a_visitor_names() {
    assert_security_lines(
        r#"
using System.Net.Sockets;
using System.Net.WebSockets;
using Microsoft.AspNetCore.Mvc;

public class StatusController(IConfiguration configuration) : ControllerBase
{
    [HttpGet]
    public async Task Read(string host, string address)
    {
        using var client = new TcpClient(host, 80); // requestUrl(request)
        await client.ConnectAsync(host, 80); // requestUrl(request)
        using var socket = new ClientWebSocket();
        await socket.ConnectAsync(new Uri(address), default); // requestUrl(request)
    }

    // most of these calls reach a server that the app names
    private async Task ReadOwn(string host)
    {
        using var client = new TcpClient(host, 80);
        await client.ConnectAsync(configuration["Mail:Host"], 25);
    }
}
"#,
    );
}

#[test]
fn finds_a_host_that_a_visitor_writes_as_numbers() {
    assert_security_lines(
        r#"
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using Microsoft.AspNetCore.Mvc;

public class StatusController(HttpClient client, IDbConnection connection) : ControllerBase
{
    [HttpGet]
    public async Task Read(string host)
    {
        var address = IPAddress.Parse(host);
        await client.GetStringAsync($"http://{address}/status"); // requestUrl(request)
        await new TcpClient().ConnectAsync(address, 80); // requestUrl(request)
        if (!IPAddress.TryParse(host, out var otherAddress)) return;
        await client.GetStringAsync($"http://{otherAddress}:8080/status"); // requestUrl
        await client.GetStringAsync($"http://{IPAddress.Loopback}/status");

        // the numbers of an address break nothing else
        Process.Start("cmd.exe", "/c ping " + address);
        Process.Start("cmd.exe", "/c ping " + otherAddress);
        System.IO.File.ReadAllText("/var/status/" + address);
        connection.Execute("delete from visits where address = '" + otherAddress + "'");
        await Response.WriteAsync($"<p>{address}</p>");
    }
}
"#,
    );
}
