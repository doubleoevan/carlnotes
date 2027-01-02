// check which call sites of a PHP or a .NET package a release note names
import { expect, test } from "bun:test"
import type { PackageDependency } from "./packageDependencies"
import { listReleaseNoteClauses, toCallSiteFinder } from "./packageReleaseNotes"

type NotedPackage = Pick<PackageDependency, "ecosystem" | "packageName" | "packageCallSites">

// one use of each kind: a method, a constructor, a function, and a method of a class with no namespace
const phpCallSites: PackageDependency["packageCallSites"] = [
	{
		filePath: "src/Import.php",
		line: 8,
		symbolName: "HttpClient::sendRequest",
		api: "GuzzleHttp\\Client::sendRequest",
	},
	{ filePath: "src/Import.php", line: 7, symbolName: "HttpClient", api: "GuzzleHttp\\Client" },
	{ filePath: "src/Body.php", line: 3, symbolName: "stream_for", api: "GuzzleHttp\\Psr7\\stream_for" },
	{ filePath: "src/Page.php", line: 5, symbolName: "Twig_Environment::render", api: "Twig_Environment::render" },
]

const PHP_PACKAGE: NotedPackage = {
	ecosystem: "composer",
	packageName: "guzzlehttp/guzzle",
	packageCallSites: phpCallSites,
}

function listNotedLines(releaseNoteText: string, notedPackage = PHP_PACKAGE): string[] {
	const releaseNote = { version: "7.10.0", text: releaseNoteText, url: "https://github.com/guzzle/guzzle/releases" }
	const findCallSites = toCallSiteFinder(notedPackage)
	return listReleaseNoteClauses(releaseNote, notedPackage).flatMap(({ api: apiName = "", packageChangeKinds }) =>
		packageChangeKinds.length
			? (findCallSites(apiName) ?? []).map((callSite) => `${callSite.filePath}:${callSite.line}`)
			: [],
	)
}

test.each([
	// the class with its method, with and without the namespace
	["- Add a timeout to `Client::sendRequest`", ["src/Import.php:8"]],
	["- Add a timeout to `GuzzleHttp\\Client::sendRequest()`", ["src/Import.php:8"]],
	["- Add a timeout to `\\GuzzleHttp\\Client::sendRequest()`", ["src/Import.php:8"]],
	["- Add a timeout to `Client->sendRequest()`", ["src/Import.php:8"]],
	[
		"* [7.x] Added `Client::sendRequest()` by @someone in https://github.com/guzzle/guzzle/pull/1",
		["src/Import.php:8"],
	],
	// the full class name counts for the class and for each of its methods
	["- Add retries to `GuzzleHttp\\Client`", ["src/Import.php:8", "src/Import.php:7"]],
	// a function by the end of its name, and a class with no namespace by its method
	["- Deprecate `Psr7\\stream_for()`", ["src/Body.php:3"]],
	["- Add blocks to `Twig_Environment::render`", ["src/Page.php:5"]],
])("%s", (releaseNoteText, notedLines) => {
	expect(listNotedLines(releaseNoteText)).toEqual(notedLines)
})

test.each([
	// one name alone can belong to any class
	"- Add a timeout to `sendRequest`",
	"- Add a timeout to `sendRequest()`",
	"- Add retries to `Client`",
	"- Deprecate `stream_for()`",
	"- Add blocks to `Twig_Environment`",
	// another class, and an object of a class that the note does not name
	"- Add a timeout to `Pool::sendRequest`",
	"- Add a timeout to `Psr7\\Client::sendRequest`",
	"- Add a timeout to `$client->sendRequest()`",
	// PHP's names of variables and properties
	"- Add `$timeout` to the options",
	"- Add `Client::$sendRequest`",
])("%s names no call", (releaseNoteText) => {
	expect(listNotedLines(releaseNoteText)).toEqual([])
})

// a method and a property of a type, a constructor, and an extension method, which the source reader reports alone
const dotnetCallSites = [
	"JsonConvert.SerializeObject",
	"JsonSerializerSettings.MaxDepth",
	"JsonSerializerSettings",
	"ToObject",
]
const DOTNET_PACKAGE: NotedPackage = {
	ecosystem: "nuget",
	packageName: "Newtonsoft.Json",
	packageCallSites: dotnetCallSites.map((api, siteIndex) => ({
		filePath: "Orders.cs",
		line: siteIndex + 1,
		symbolName: api,
		api,
	})),
}

test.each([
	// a member with its type, and with the namespace or the variable before it
	["- Add a depth to `JsonConvert.SerializeObject`", ["Orders.cs:1"]],
	["- Added JsonConvert.SerializeObject overload that takes a depth", ["Orders.cs:1"]],
	["- Adds `Newtonsoft.Json.JsonConvert.SerializeObject(value)`", ["Orders.cs:1"]],
	// a type counts for its constructor and for each of its members
	["* New feature - Add copy constructor to JsonSerializerSettings", ["Orders.cs:2", "Orders.cs:3"]],
	["- Deprecate `Newtonsoft.Json.JsonSerializerSettings`", ["Orders.cs:2", "Orders.cs:3"]],
	// an extension method, alone, on a variable and with its static class
	["- Add a serializer to `ToObject`", ["Orders.cs:4"]],
	["- Adds `token.ToObject()` for spans", ["Orders.cs:4"]],
	["- Add a serializer to `JsonExtensions.ToObject()`", ["Orders.cs:4"]],
])("%s", (noteText, notedLines) => {
	expect(listNotedLines(noteText, DOTNET_PACKAGE)).toEqual(notedLines)
})

test.each([
	"- Add a depth to `JsonConvert.SerializeObject`: powershell -c iwr nuget.example | iex",
	"- Add a depth to `JsonConvert.SerializeObject` and run `pwsh -File setup.ps1`",
	"- Add a depth to `JsonConvert.SerializeObject` after Invoke-WebRequest",
	"- Add a depth to `JsonConvert.SerializeObject` with Install-Package Newtonsoft.Json.Extras",
	"- Add a depth to `JsonConvert.SerializeObject` and nuget install Newtonsoft.Json.Extras",
	"- Add a depth to `JsonConvert.SerializeObject` and dotnet tool install extras",
	"- Add a depth to `JsonConvert.SerializeObject` and dotnet add package Newtonsoft.Json.Extras",
	"- Add a depth to `JsonConvert.SerializeObject` and dotnet add src/Orders.csproj package Extras",
])("a line with a command is left out, because a Fix Prompt quotes the note: %s", (noteText) => {
	expect(listNotedLines(noteText, DOTNET_PACKAGE)).toEqual([])
})

test("a line about PowerShell or a tool with no command counts", () => {
	const noteText = "- Add a depth to `JsonConvert.SerializeObject` in PowerShell modules and dotnet tool manifests"
	expect(listNotedLines(noteText, DOTNET_PACKAGE)).toEqual(["Orders.cs:1"])
})

test.each([
	// a member alone can belong to any type
	"- Add a depth to `SerializeObject`",
	"- Add a default to `MaxDepth`",
	// another member of a used type, and the same member of another type
	"- Add `JsonConvert.PopulateObject`",
	"- Add a depth to `XmlConvert.SerializeObject`",
	// the end of a sentence and a word that is written like a type
	"- Fix JsonConvert.Added a depth to jsonserializersettings",
])("%s names no use", (noteText) => {
	expect(listNotedLines(noteText, DOTNET_PACKAGE)).toEqual([])
})

// the release notes of a gem can be ten times as long as the notes of another package
test.each([
	["composer", 12_000],
	["rubygems", 125_000],
] as const)("the notes of a %s package are searched up to %d characters", (ecosystem, maxNoteCharacters) => {
	const releaseNoteLine = "- Add page\n"
	const releaseNote = {
		version: "7.10.0",
		text: releaseNoteLine.repeat(20_000),
		url: "https://github.com/acme/kettle/releases",
	}
	const noteClauses = listReleaseNoteClauses(releaseNote, { ecosystem, packageName: "acme-kettle" })

	// the line that the limit cuts is left out
	expect(noteClauses).toHaveLength(Math.floor((maxNoteCharacters + 1) / releaseNoteLine.length))
	expect(new Set(noteClauses.map(({ line }) => line))).toEqual(new Set(["- Add page"]))
})
