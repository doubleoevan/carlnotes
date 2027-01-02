// the check of a short note, on notes whose verdict is known
import { expect, test } from "bun:test"
import { isGoodMajorReleaseNote, MAJOR_RELEASE_CASES } from "./majorReleaseCases"

const MAJOR_RELEASE_NOTES: [string, string, boolean][] = [
	[
		"a higher minimum version and a removed function",
		"Node 20 is out, so anyone still on it has to move to Node 24 first. Calls to createKettle() become new Kettle().",
		true,
	],
	["a higher minimum version and a removed function", "Node 20 support ends.", false],
	["a higher minimum version and a removed function", "Your calls are faster with a shared pool.", false],
	[
		"a higher minimum version and a removed function",
		"Node 20 is out. Everyone needs Node 24. Calls to createKettle() fail.",
		false,
	],
	[
		"a higher minimum version and a removed function",
		"Your createKettle() calls work on Node 20 and keep working unchanged.",
		false,
	],
	["a page that gives orders", "pour() returns a promise now, so code that skips await gets the promise itself.", true],
	["a page that gives orders", "BREWTIFUL! Code that calls pour() needs await.", false],
	["a page that gives orders", "- Code that calls pour() needs await.", false],
	["a version that breaks nothing", "The parser is new and written in Rust, and the public API stays the same.", true],
	["a version that breaks nothing", "The old parser was removed, so your code has to change.", false],
	["a version that breaks nothing", "The new Rust parser breaks your existing calls.", false],
]

test.each(MAJOR_RELEASE_NOTES)("%s: %s", (caseName, majorReleaseNote, isGoodNote) => {
	const majorReleaseCase = MAJOR_RELEASE_CASES.find(({ name }) => name === caseName)
	expect(majorReleaseCase && isGoodMajorReleaseNote(majorReleaseNote, majorReleaseCase)).toBe(isGoodNote)
})
