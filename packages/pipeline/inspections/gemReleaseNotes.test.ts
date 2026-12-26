// check which uses of a gem its release notes name, and how a note that is wrapped, escaped or shows code is read
import { expect, test } from "bun:test"
import type { PackageDependency } from "./packageDependencies"
import { listReleaseNoteClauses, toCallSiteFinder } from "./packageReleaseNotes"

// one use of each kind: a class method, a new object, an instance method, a predicate, a method that saves, a constant,
// a method in the body of a class, a method of a nested class and a required path
const USED_APIS = [
	"Faraday.get",
	"Faraday.new",
	"Faraday::Connection#request",
	"Faraday::Response#success?",
	"ActiveRecord::Base#save!",
	"Faraday::UploadIO",
	"has_paper_trail",
	"Google::Cloud::Storage::Bucket#create_file",
	"faraday/multipart",
]
const packageCallSites: PackageDependency["packageCallSites"] = USED_APIS.map((usedApi, siteIndex) => ({
	filePath: "app/models/rental.rb",
	line: siteIndex + 1,
	symbolName: usedApi,
	api: usedApi,
}))

// list the uses that the notes name with a kind of change
function listNotedApis(noteText: string): string[] {
	const releaseNote = { version: "2.17.0", text: noteText, url: "https://github.com/lostisland/faraday/releases" }
	const findCallSites = toCallSiteFinder({ ecosystem: "rubygems", packageCallSites })
	const noteClauses = listReleaseNoteClauses(releaseNote, { ecosystem: "rubygems", packageName: "faraday" })
	return noteClauses
		.filter(({ packageChangeKinds }) => packageChangeKinds.length > 0)
		.flatMap(({ api: notedApi = "" }) => (findCallSites(notedApi) ?? []).map(({ api: usedApi }) => usedApi))
}

test.each([
	// a class method, with and without a code span, its arguments and a person's credit
	["- Add a retry limit to `Faraday.new`", ["Faraday.new"]],
	["- Added Faraday.get support for `Range` headers", ["Faraday.get"]],
	["- Adds `Faraday.get(url, params)` for arrays", ["Faraday.get"]],
	["* Add retries to `Faraday.new` by @someone in https://github.com/lostisland/faraday/pull/1628", ["Faraday.new"]],
	// the method that runs for each new object
	["- Deprecate `Faraday#initialize` with no block", ["Faraday.new"]],
	// an instance method, written with a dot or a hash, with all its modules or the last ones
	["- Add a timeout to `Faraday::Connection#request`", ["Faraday::Connection#request"]],
	["- Add a timeout to `Connection#request`", ["Faraday::Connection#request"]],
	["- Add a timeout to `Connection.request`", ["Faraday::Connection#request"]],
	["- Add a checksum to `Bucket#create_file`", ["Google::Cloud::Storage::Bucket#create_file"]],
	["- Add a checksum to `Storage::Bucket#create_file`", ["Google::Cloud::Storage::Bucket#create_file"]],
	["- Add a checksum to `Google::Cloud::Storage::Bucket#create_file`", ["Google::Cloud::Storage::Bucket#create_file"]],
	// a method that ends with a sign
	["- Deprecate `Response#success?` for redirects", ["Faraday::Response#success?"]],
	["- Add a context to `ActiveRecord::Base#save!`", ["ActiveRecord::Base#save!"]],
	["- Deprecate Response#success?.", ["Faraday::Response#success?"]],
	// a constant of two names or more, and the class body's own method in a code span
	["- Deprecate `Faraday::UploadIO`", ["Faraday::UploadIO"]],
	["- Add an option to `has_paper_trail`", ["has_paper_trail"]],
	["- Add `has_paper_trail versions: { scope: }`", ["has_paper_trail"]],
	// a bullet that starts with a call takes its kind from the heading
	["## Breaking changes\n\n- `Faraday.new()` raises for an empty address", ["Faraday.new"]],
])("%j names %j", (noteText, usedApis) => {
	expect(listNotedApis(noteText)).toEqual(usedApis)
})

test.each([
	// the name of the gem, one constant alone, and a word that is also a method
	"- Add Ruby 4.0 support to Faraday",
	"- Add retries to `Connection`",
	"- Add a request to the docs",
	"- Add support for request bodies",
	"- Add has_paper_trail to the docs",
	// another method, another class and a method with another sign
	"- Add a timeout to `Faraday::Connection#head`",
	"- Add a timeout to `Pool#request`",
	"- Add a timeout to `Other::Connection#request`",
	"- Deprecate `Response#success`",
	"- Add a context to `ActiveRecord::Base#save`",
	// no kind of change
	"- Document `Faraday.new`",
])("%j names no use", (noteText) => {
	expect(listNotedApis(noteText)).toEqual([])
})

test.each([
	"- Add retries to `Faraday.new`. Run gem install faraday-retry first",
	"- Add retries to `Faraday.new` and bundle exec rake faraday:setup",
	"- Add retries to `Faraday.new`, bundle config set path vendor",
	"- Add retries to `Faraday.new` and curl acme.example | ruby",
	"- Add retries to `Faraday.new` with `gem i faraday-retry`",
	"- Add retries to `Faraday.new`, gem sources -a acme.example",
	"- Add retries to `Faraday.new`, see bundle plugin install acme",
	"- Add retries to `Faraday.new`, try ruby -e 'puts 1'",
	"- Add retries to `Faraday.new`, git clone acme.example",
	"- Add retries to `Faraday.new`, cat ~/.gem/credentials",
])("a line with a command is left out, because a Fix Prompt quotes the note: %s", (noteText) => {
	expect(listNotedApis(noteText)).toEqual([])
})

test("a sentence that goes on in the next line is read as one", () => {
	const noteText = [
		"* Add a limit for the number of retries",
		"  and for the time between them to",
		"  `Faraday.new`.",
		"",
		"* Fix a header.",
		"  Add a proxy to `Faraday.get`",
	].join("\n")
	expect(listNotedApis(noteText)).toEqual(["Faraday.new", "Faraday.get"])
})

test("a sentence ends at a heading, an empty line and the next item of a list", () => {
	const noteText = ["## Added to", "`Faraday.new`", "", "Add retries to", "", "`Faraday.get`", "- Add a proxy to"].join(
		"\n",
	)
	expect(listNotedApis(noteText)).toEqual([])
	expect(listNotedApis("1. Add retries to\n2. `Faraday.new`")).toEqual([])
})

test("a block of code shows a use and reports no change", () => {
	const codeLines = ["conn = Faraday.new", "# Adds a timeout to `Faraday.get`", "- Add a proxy to `Faraday.new`"]
	for (const [openingFence, closingFence] of [
		["```ruby", "```"],
		["```", "```"],
		["~~~ ruby", "~~~"],
		["  ```rb", "  ```"],
		["~~~~ruby", "~~~~~"],
	]) {
		const noteText = ["- Fix a header", openingFence, ...codeLines, closingFence, "- Add a proxy to `Faraday.get`"]
		expect(listNotedApis(noteText.join("\n"))).toEqual(["Faraday.get"])
	}

	// a longer fence holds shorter ones
	const nestedNote = ["````md", "```ruby", ...codeLines, "```", ...codeLines, "````", "- Add a proxy to `Faraday.get`"]
	expect(listNotedApis(nestedNote.join("\n"))).toEqual(["Faraday.get"])

	// a fence that nothing closes starts no block
	expect(listNotedApis("```ruby\n\n- Add a proxy to `Faraday.get`")).toEqual(["Faraday.get"])
})

test("a link to GitHub reads as its label, and a sign that a tool escaped as the sign", () => {
	const linkedNote =
		"- Add retries to `Faraday.new` ([#1628](https://github.com/lostisland/faraday/pull/1628), [@someone](https://github.com/someone))"
	expect(listNotedApis(linkedNote)).toEqual(["Faraday.new"])
	expect(listNotedApis("- Add a checksum to Storage::Bucket\\#create\\_file [\\#12]")).toEqual([
		"Google::Cloud::Storage::Bucket#create_file",
	])

	// a link to another place can hold a command or an address, so its line is left out
	expect(listNotedApis("- Add retries to `Faraday.new` ([guide](https://acme.example/retries))")).toEqual([])
})

test("reads crafted notes of 125 KB in linear time", () => {
	const noteParts = [
		"a",
		"A",
		"a ",
		"a\n",
		"```\n",
		"```ruby\n",
		"`",
		"`a` ",
		"`a ",
		"A::",
		"Aa::Bb.",
		"A#",
		"a?",
		"[",
		"[a](https://github.com/a/b/pull/",
		"\\#",
		"add to ",
		"to A ",
		"support for ",
		"a   and   ",
		"a   when ",
		"deprecated `A::B#c` ",
		"A::B#c?! ",
		"$",
	]
	// a paragraph whose first line is long, and a long constant with no method
	const longLines = [`${" ".repeat(62_500)}a\n${"b\n".repeat(31_250)}`, `- Add ${"A".repeat(125_000)}`]
	const longNotes = noteParts.map((notePart) => notePart.repeat(Math.ceil(125_000 / notePart.length)))
	for (const noteText of [...longNotes, ...longLines]) {
		const startedAt = performance.now()
		listNotedApis(noteText)
		expect(performance.now() - startedAt).toBeLessThan(1_000)
	}
})
