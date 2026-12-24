// check which call sites of a PHP package a release note names
import { expect, test } from "bun:test"
import type { PackageDependency } from "./packageDependencies"
import { listReleaseNoteClauses, toCallSiteFinder } from "./packageReleaseNotes"

// one use of each kind: a method, a constructor, a function, and a method of a class with no namespace
const packageCallSites: PackageDependency["packageCallSites"] = [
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

function listNotedLines(releaseNoteText: string): string[] {
	const notedPackage = { ecosystem: "composer", packageName: "guzzlehttp/guzzle", packageCallSites } as const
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
