// Go examples: the expressions that the app accepts, and the error that a Go call returns beside its value
import { expect, test } from "bun:test"
import { type SkillEvidence, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { toGoCallResult, toRecordedObservation } from "./exampleObservations"
import { readDraftProposal } from "./guideRepositoryTestFixtures"
import type { SkillProposal } from "./proposeSkillEntries"

// the Go expressions that the tests of the source reader read too
type GoExamples = Record<"accepted" | "refused", Record<string, string>>
const goExamplesFile = Bun.file(
	new URL("../../../crates/source-reader/tests/fixtures/go-examples.json", import.meta.url),
)
const goExamples: GoExamples = await goExamplesFile.json()

// a Go module whose newest release changed Parse
const GUIDE_SECTION: SkillEvidence = {
	...skillPackageFromKey("go:example.org/acme/v3"),
	url: "https://example.org/changelog",
	text: "## v3.1.0\nParse now rejects an empty text. NewParseError has a code.",
	version: "v3.1.0",
	versions: ["v3.0.0", "v3.1.0"],
}

test.each(Object.entries(goExamples.accepted))("the app accepts %s", async (_formDescription, goExpression) => {
	expect((await readExampleProposal({ bad: goExpression })).reason).toBeUndefined()
})

// the contract refuses a text that is too short for any call
test.each(Object.entries(goExamples.refused))("the app refuses %s", async (_formDescription, goExpression) => {
	const { entry, reason } = await readExampleProposal({ bad: goExpression })
	expect(entry).toBeUndefined()
	expect(reason).toMatch(
		/^(?:Use one Go expression|Use the package binding|Unsupported language expression|check\.bad Too small)/,
	)
})

test("a Go result is recorded as one compact JSON text with sorted keys", async () => {
	const recordedObservation =
		'value:{"error":true,"message":"empty <text>","value":{"a":[1,{"b":2,"c":null}],"type":"*acme.Row"}}'
	const writtenObservation =
		'value: { "value": {"type": "*acme.Row", "a": [1, {"c": null, "b": 2}]}, "message": "empty \\u003ctext\\u003e", "error": true }'
	expect((await readExampleProposal({ after: writtenObservation })).entry?.check).toMatchObject({
		after: recordedObservation,
	})

	// any other observation stays as it is
	expect(toRecordedObservation("value:1.50")).toBe("value:1.5")
	for (const exampleObservation of ["error:Panic", "diagnostic:undefined", "value:{not json}", 'value:"a b"']) {
		expect(toRecordedObservation(exampleObservation)).toBe(exampleObservation)
	}
})

test("the result of a Go call needs an error flag and a value", async () => {
	expect(toGoCallResult('value:{"error":false,"value":3}')).toEqual({ error: false, value: 3 })
	expect(toGoCallResult('value:{"error":true,"message":"empty","value":null}')?.message).toBe("empty")
	for (const exampleObservation of [
		'value:{"error":"none","value":3}',
		'value:{"error":true}',
		"value:null",
		"error:Panic",
	]) {
		expect(toGoCallResult(exampleObservation)).toBeUndefined()
	}
})

test("a Go call can return no error before the release or with the correction", async () => {
	const failedCallObservation = 'value:{"error":true,"message":"empty","value":null}'
	expect((await readExampleProposal({ after: failedCallObservation })).entry).toBeDefined()
	expect((await readExampleProposal({ before: failedCallObservation })).reason).toContain(
		"Expect a change and a working correction",
	)
	expect((await readExampleProposal({ corrected: failedCallObservation })).reason).toContain(
		"Expect a change and a working correction",
	)
	expect((await readExampleProposal({ after: "value:{error: true}" })).reason).toContain(
		"Write an observed value as compact JSON",
	)
})

test("the public text can claim only the error and the value that the call returned", async () => {
	const failedCallObservation = 'value:{"error":true,"message":"empty","value":null}'
	const workingCallObservation = 'value:{"error":false,"value":7}'
	for (const why of ["Parse returns an error.", "Parse returns null.", "Parse gives a parse error."]) {
		expect((await readExampleProposal({ why, after: failedCallObservation })).entry?.why).toBe(why)
		expect((await readExampleProposal({ why, after: workingCallObservation })).entry).toBeUndefined()
	}

	// the opposite claims are true for a call without an error
	for (const why of ["Parse no longer returns an error.", "Parse returns 7.", "Parse returns a nil error."]) {
		expect((await readExampleProposal({ why, after: workingCallObservation })).entry?.why).toBe(why)
	}

	// the refusal says which part of the result differs
	for (const errorClaim of ["returns no error", "returns a nil error", "no longer returns an error"]) {
		expect((await readExampleProposal({ why: `Parse ${errorClaim}.`, after: failedCallObservation })).reason).toBe(
			"Unobserved error",
		)
	}
	expect((await readExampleProposal({ why: "Parse returns 8.", after: workingCallObservation })).reason).toBe(
		"Unobserved value",
	)

	// a value alone, a panic and a compiler message have no returned error
	for (const observationAfterRelease of ["value:2", "error:Panic", "diagnostic:undefined"]) {
		expect((await readExampleProposal({ why: "Parse returns an error.", after: observationAfterRelease })).reason).toBe(
			"Unobserved error",
		)
	}
})

test("the public text can have a name of the Go package that ends in Error", async () => {
	const errorNameExample = { api: "NewParseError", bad: 'pkg.NewParseError("a")', good: 'pkg.NewParseError("a", 1)' }
	const why = "NewParseError needs a code."
	expect(
		(await readExampleProposal({ ...errorNameExample, why, after: "diagnostic:not enough arguments" })).entry?.why,
	).toBe(why)
	expect((await readExampleProposal({ why: "Parse throws ParseError.", after: "error:Panic" })).reason).toBe(
		"Unobserved exception",
	)
})

type ExampleEntryDraftOptions = {
	api?: string
	why?: string
	bad?: string
	good?: string
	before?: string
	after?: string
	corrected?: string
}

// read the writer's draft of one example. the draft is valid except for the given fields
function readExampleProposal({
	api = "Parse",
	why,
	...exampleFields
}: ExampleEntryDraftOptions): Promise<SkillProposal> {
	const exampleCheck = {
		mode: "example",
		bad: 'pkg.Parse("")',
		good: 'pkg.Parse("a")',
		before: 'value:{"error":false,"value":0}',
		after: 'value:{"error":false,"value":1}',
		corrected: 'value:{"error":false,"value":2}',
		...exampleFields,
	}
	const entryDraft = {
		api,
		kinds: ["upgrades"],
		lookFor: `Calls to ${api}.`,
		why: why ?? `${api} gives another value.`,
		fix: `Pass a text to ${api}.`,
		check: exampleCheck,
	}
	return readDraftProposal(entryDraft, GUIDE_SECTION)
}
