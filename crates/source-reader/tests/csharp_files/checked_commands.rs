//! Checks which commands, scripts and serialized objects a Security read of C# finds.

use crate::marked_checks::assert_security_lines;

#[test]
fn finds_a_command_with_a_value_in_it() {
    assert_security_lines(
        r#"
using System.Diagnostics;

public class Tools
{
    void Run(string name, string[] names, int size)
    {
        Process.Start("convert", name); // shellCommand
        Process.Start(name); // shellCommand
        Process.Start(new ProcessStartInfo("convert", $"-resize {name}")); // shellCommand
        var start = new ProcessStartInfo { FileName = "/bin/sh", Arguments = $"-c \"convert {name}\"" }; // shellCommand
        start.Arguments = name; // shellCommand
        using var process = new Process();
        process.StartInfo.FileName = name; // shellCommand
        process.Start();
        using var tool = new Process
        {
            StartInfo =
            {
                FileName = name, // shellCommand
                Arguments = $"-resize {name}", // shellCommand
                UseShellExecute = false
            },
            EnableRaisingEvents = true
        };
    }

    void RunFixed(string name, string[] names, int size)
    {
        Process.Start("convert", "--version");
        Process.Start("convert", names);
        Process.Start("convert", "-resize " + size);
        var start = new ProcessStartInfo("convert", ["-resize", name]);
        start.ArgumentList.Add(name);
        Process.Start(start);
        using var tool = new Process { StartInfo = { FileName = "convert", Arguments = "--version" } };
    }
}
"#,
    );
}

#[test]
fn finds_a_list_of_arguments_that_a_shell_gets() {
    assert_security_lines(
        r#"
using System.Diagnostics;
using System.Management.Automation;

public class Tools
{
    private const string Shell = "/bin/bash";

    void Run(string name, string[] names)
    {
        Process.Start("cmd.exe", ["/c", "echo " + name]); // shellCommand
        Process.Start("CMD.exe", ["/C", "echo " + name]); // shellCommand
        Process.Start("/bin/sh", new[] { "-c", $"echo {name}" }); // shellCommand
        Process.Start(Shell, new List<string> { "-c", name }); // shellCommand
        Process.Start(new ProcessStartInfo("powershell", ["-Command", name])); // shellCommand
        PowerShell.Create().AddCommand(name); // shellCommand
        Process.Start("cmd.exe", ["/c", "echo done"]);
        Process.Start("git", ["clone", name]);
        Process.Start("tools/shell-check", ["-c", name]);
        PowerShell.Create().AddCommand("Get-Item").AddArgument(name);
    }
}
"#,
    );
}

#[test]
fn finds_a_script_and_an_assembly_that_can_change() {
    assert_security_lines(
        r#"
using System.Reflection;
using Microsoft.AspNetCore.Http;
using Microsoft.CodeAnalysis.CSharp.Scripting;

public class Scripts
{
    async Task Run(string code, HttpRequest request)
    {
        await CSharpScript.EvaluateAsync(code); // dynamicCode
        await CSharpScript.EvaluateAsync<int>("1 + 1");
        Assembly.LoadFrom(code); // dynamicCode
        Assembly.Load(new AssemblyName(code)); // dynamicCode
        Assembly.Load("Clinic.Plugins");
        Type.GetType(code);
        Type.GetType(request.Query["type"]); // dynamicCode(request)
        Activator.CreateInstance(Type.GetType("Clinic.Visit"));
        typeof(Scripts).Assembly.GetType(code);
        typeof(Scripts).Assembly.GetType(request.Query["type"]); // dynamicCode(request)
        Assembly.GetExecutingAssembly().GetType(request.Query["type"]); // dynamicCode(request)
        Activator.CreateInstance("Clinic", code);
        Activator.CreateInstance("Clinic", request.Query["type"]); // dynamicCode(request)
    }
}
"#,
    );
}

#[test]
fn finds_code_that_a_script_engine_or_a_compiler_gets() {
    assert_security_lines(
        r#"
using System.CodeDom.Compiler;
using Microsoft.ClearScript.V8;
using Microsoft.CSharp;
using RazorEngine;
using RazorEngine.Templating;
using RazorLight;

public class Scripts(IRazorLightEngine razor)
{
    async Task Run(string code, object model)
    {
        using var engine = new V8ScriptEngine();
        engine.Execute(code); // dynamicCode
        engine.Evaluate("visits.js", code); // dynamicCode
        engine.Execute("visits.js", "count()");
        new CSharpCodeProvider().CompileAssemblyFromSource(new CompilerParameters(), code); // dynamicCode
        Engine.Razor.RunCompile(code, "visits", null, model); // dynamicCode
        await razor.CompileRenderStringAsync("visits", code, model); // dynamicCode
        await razor.CompileRenderStringAsync("visits", "@Model.Name", model);
    }
}
"#,
    );
}

#[test]
fn finds_a_serializer_that_builds_any_type() {
    assert_security_lines(
        r#"
using System.Runtime.Serialization.Formatters.Binary;
using Newtonsoft.Json;

public class Serializers
{
    object Read(Stream stream, string json)
    {
        var settings = new JsonSerializerSettings { TypeNameHandling = TypeNameHandling.Auto }; // dynamicCode
        settings.TypeNameHandling = TypeNameHandling.None;
        JsonConvert.DeserializeObject(json, settings);
        return new BinaryFormatter().Deserialize(stream); // dynamicCode
    }

    void Configure(IServiceCollection services)
    {
        services.AddMvc().AddNewtonsoftJson(options => options.SerializerSettings.TypeNameHandling = TypeNameHandling.All); // dynamicCode
        services.AddMvc().AddNewtonsoftJson(options => options.SerializerSettings.TypeNameHandling = TypeNameHandling.None);
    }
}
"#,
    );
}
