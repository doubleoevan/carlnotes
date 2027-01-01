import { afterEach, expect, mock, test } from "bun:test"
import { fileReadEstimate, toInspectionReservationCents } from "@carlnotes/contracts/inspectionEstimates"
import { mayTakeFileClaim } from "@carlnotes/db/inspectionFileNotes"
import {
	type FileInput,
	fileBatches,
	fileInputs,
	fileReadPrompt,
	type InspectionFileNote,
	joinFileNote,
	parseFileNotes,
} from "./inspectionFileNotes"
import { readInspectionSource } from "./inspectionSourceReader"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { restoreReaderTestSettings, toTestSourceReaderFile, useFixtureBinary } from "./sourceReadTestFixtures"

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

test("a route edit, kind switch or changed module pick reuses identical local inputs", async () => {
	useFixtureBinary()
	const prompt = await fileReadPrompt(true)
	const files = new Map([
		["src/work.ts", "export function work(id:string){ return db.find(id) }"],
		["api/route.ts", "import {work} from '../src/work'\nexport const GET=()=>work('a')"],
	])
	const paid = new Set<string>()
	async function misses(inspectionKind: "performance" | "security" | "quality"): Promise<number> {
		const source = await readInspectionSource({ files, inspectionKind, metrics: {} })
		const entries = fileInputs(source, files, prompt, "platform/claude-opus-5-6")
		const earlier = paid.size
		// Observe payment once per input across the three independent maps.
		for (const entry of entries) {
			paid.add(entry.digest)
		}
		expect(entries.length).toBe(files.size)
		return paid.size - earlier
	}
	// Read both files only on the first pass.
	expect(await misses("performance")).toBe(2)
	expect(await misses("quality")).toBe(0)
	expect(await misses("security")).toBe(0)
	files.set("api/route.ts", "export const GET=()=>null")
	expect(await misses("performance")).toBe(1)
	// Shrink, restore and expand a module selection without invalidating the helper.
	files.delete("api/route.ts")
	expect(await misses("quality")).toBe(0)
	files.set("other.ts", "export const a=2")
	expect(await misses("security")).toBe(1)
})

test("hint digests include every check and exclude route and selection order", async () => {
	useFixtureBinary()
	const files = new Map([
		["a.ts", "eval(name)"],
		["b.ts", "export const b=0"],
	])
	const source = await readInspectionSource({ files, inspectionKind: "performance", metrics: {} })
	const prompt = await fileReadPrompt(true)
	const digests = (model: string, identity = prompt.identity): Map<string, string> =>
		new Map(fileInputs(source, files, { ...prompt, identity }, model).map((item) => [item.path, item.digest]))
	const initial = digests("opus")
	// Require a different reader and a different prompt to miss the former note.
	expect(digests("other")).not.toEqual(initial)
	expect(digests("opus", "new")).not.toEqual(initial)
	source.localHints = Array.from({ length: 1101 }, () => [
		"security",
		{ path: "a.ts", line: 1, subject: "injection", checkName: "dynamicCode" },
	])
	const revised = digests("opus")
	expect(revised.get("a.ts")).not.toBe(initial.get("a.ts"))
	expect(revised.get("b.ts")).toBe(initial.get("b.ts"))
	// Keep every local check even beyond both historical cutoffs.
	const inputs = fileInputs(source, files, prompt, "opus")
	expect(inputs.find((input) => input.path === "a.ts")?.hints).toHaveLength(1101)
	const other = await fileReadPrompt(false)
	expect(other.kinds).not.toContain("security")
	expect(fileInputs(source, files, other, "other").every((input) => input.hints.length === 0)).toBe(true)
})

function sampleInput(text: string): FileInput {
	return {
		file: toTestSourceReaderFile("a.ts"),
		path: "a.ts",
		hash: "a",
		digest: "a",
		text,
		hints: [],
		kinds: ["performance"],
	}
}

test("large inputs partition all lines without repeating a range", () => {
	const lines = Array.from({ length: 12000 }, (_, index) => `content${index}`)
	const batches = fileBatches([sampleInput(lines.join("\n"))])
	expect(batches.length).toBeGreaterThan(1)
	expect(batches.flatMap((batch) => batch.flatMap((range) => range.lines))).toEqual(lines)
})

const lead: InspectionFileNote["leads"][number] = {
	kind: "performance",
	subject: "databaseQueries",
	findingType: "nPlusOneQuery",
	line: 1,
	symbol: "list",
	reason: "One request per row",
	strength: "strong",
}
const fact = { line: 1, purpose: "List orders", operations: [], packages: [], flows: [] }
const note: InspectionFileNote = { facts: [fact], leads: [lead] }

test("accept a complete structured note only for the permitted span, type and strength", () => {
	const input = sampleInput("function list(){return orders}")
	const batch = fileBatches([input]).flat()
	const { symbol: _, ...local } = lead
	const row = { id: 0, facts: [fact], leads: [local] }
	const count = (record: unknown): number => parseFileNotes(batch, JSON.stringify([record])).size
	// Clean copied source and reject unknown types and forbidden Security contributions.
	expect(count(row)).toBe(1)
	expect(count({ ...row, facts: [] })).toBe(0)
	expect(count({ ...row, facts: [{ ...fact, purpose: "private-server-1234abcd" }] })).toBe(0)
	expect(count({ ...row, facts: [{ ...fact, purpose: input.text }] })).toBe(1)
	// Strip a copied line even when a different file in the batch supplied it.
	const sibling = sampleInput("return accountPreferences.enabled")
	const mixed = fileBatches([input, sibling]).flat()
	const copied = { ...row, facts: [{ ...fact, purpose: sibling.text }] }
	const recovered = parseFileNotes(mixed, JSON.stringify([copied])).get(0)
	expect(recovered?.facts[0]?.purpose).toBe("See declaration on line 1")
	expect(recovered?.leads).toHaveLength(1)
	// Keep the surrounding observation and remove copied operations.
	const marked = {
		...row,
		facts: [{ ...fact, purpose: "List `orders`;", operations: [sibling.text, "iterate => count"] }],
		leads: [{ ...local, reason: `${input.text}\nOne request per row` }],
	}
	const cleaned = parseFileNotes(mixed, JSON.stringify([marked])).get(0)
	expect(cleaned?.facts[0]).toMatchObject({ purpose: "List orders", operations: ["iterate count"] })
	expect(cleaned?.leads[0]?.reason).toBe(lead.reason)
	// Reject each invalid field independently.
	for (const patch of [
		{ line: 2 },
		{ strength: "possible" },
		{ kind: "security" },
		{ findingType: "unknown" },
		{ subject: "cleanup" },
	]) {
		expect(count({ ...row, leads: [{ ...local, ...patch }] })).toBe(0)
	}
})

test("mask a secret repeated outside the declaration before building any note", () => {
	const value = "SyntheticValue8091"
	const snapshotFiles = new Map([
		[".env.sample", `database_password=${value}`],
		["a.ts", `const data='${value}'`],
	])
	const masked = redactInspectionModelFiles({
		inspectionKind: "security",
		snapshotFiles,
		selectionFiles: snapshotFiles,
		repository: { githubRepositoryId: 42, visibility: "public" },
	})
	expect([...masked.values()].join("")).not.toContain(value)
})

test("a lost receipt never authorizes a second attempt by the same Inspection", () => {
	expect(mayTakeFileClaim("first", "first", true, true)).toBe(false)
	expect(mayTakeFileClaim("first", "second", false, false)).toBe(false)
	expect(mayTakeFileClaim("first", "second", true, false)).toBe(true)
	expect(mayTakeFileClaim("first", "second", false, true)).toBe(true)
})

test("include fallback and guidance in the first Performance quote and charge warm work separately", () => {
	const options = {
		inspectionKind: "performance",
		inspectionModel: "anthropicStandard",
		analyzer: "anthropicStandard",
		defaultInspectionModel: "anthropicStandard",
	} as const
	const fixed = fileReadEstimate({ ...options, missingBytes: 0 }).calculatedCents
	const cold = fileReadEstimate({ ...options, missingBytes: 182812, missingFiles: 40 })
	const warm = fileReadEstimate({ ...options, missingBytes: 0, missingFiles: 0, knownLeads: 19 })
	// Pay for 19 due leads in both cases. Only the cold quote includes discovery.
	expect(cold.calculatedCents - fixed).toBe(397)
	expect(warm.calculatedCents - fixed).toBe(268)
})

test.each([
	["quality", "anthropicStandard", 640],
	["security", "anthropicStandard", 484],
	["performance", "anthropicPremium", 1100],
] as const)(
	"the first %s quote on %s includes the second checks of 100 leads",
	(inspectionKind, analyzer, leadsCents) => {
		const options = { inspectionKind, inspectionModel: analyzer, analyzer, missingBytes: 0 }
		const withoutLeads = fileReadEstimate(options).calculatedCents
		expect(fileReadEstimate({ ...options, knownLeads: 100 }).calculatedCents - withoutLeads).toBe(leadsCents)

		// a measured price replaces it, because its receipts hold the checks
		const samples = [{ resolvedLeads: 50, analysisMicros: 5e6 }]
		expect(fileReadEstimate({ ...options, knownLeads: 100, samples }).calculatedCents - withoutLeads).toBe(1000)
	},
)

test.each([
	["anthropicStandard", 500],
	["anthropicPremium", 1000],
] as const)("ten tool sessions beyond the usual share add their own price on %s", (analyzer, sessionsCents) => {
	const options = {
		inspectionKind: "quality",
		inspectionModel: analyzer,
		analyzer,
		missingBytes: 0,
		knownLeads: 100,
	} as const
	const centsWithoutSessions = fileReadEstimate(options).calculatedCents
	const centsWithSessions = fileReadEstimate({ ...options, extraLeadSessions: 10 }).calculatedCents
	expect(centsWithSessions - centsWithoutSessions).toBe(sessionsCents)
})

test("compare before the floor and replace projected work without authorizing a larger hold", () => {
	const options = {
		inspectionKind: "performance",
		inspectionModel: "anthropicStandard",
		analyzer: "anthropicStandard",
		missingBytes: 1e6,
	} as const
	const cold = fileReadEstimate(options)
	const reserved = toInspectionReservationCents("performance", cold.estimateCents)
	const actual = fileReadEstimate({ ...options, actualLeads: 1000 })
	expect(cold.calculatedCents).toBeLessThan(actual.calculatedCents)
	expect(reserved).toBe(toInspectionReservationCents("performance", cold.estimateCents))
	// Price analysis once from physical receipts and valid denominators.
	const samples = [
		{ missingBytes: 1e6, writtenLeads: 100, discoveryMicros: 1e6, resolvedLeads: 50, analysisMicros: 2e6 },
	]
	const measured = fileReadEstimate({ ...options, samples })
	expect(measured.calculatedCents - fileReadEstimate({ ...options, missingBytes: 0 }).calculatedCents).toBe(500)
	const stack = { ...options, inspectionKind: "upgrades" as const, missingBytes: 0 }
	expect(fileReadEstimate(stack).estimateCents).toBe(500)
	expect(fileReadEstimate(stack).calculatedCents).toBeLessThan(500)
})

test("assemble a split note when a missing earlier range arrives last", () => {
	const input = sampleInput(`${"a".repeat(30000)}\n${"b".repeat(30000)}`)
	const parts = { 2: note }
	expect(joinFileNote(input, parts)).toBeUndefined()
	expect(joinFileNote(input, { ...parts, 1: note })?.facts).toHaveLength(2)
	expect(joinFileNote(input, { ...parts, 3: note })).toBeUndefined()
})

test("describe invalid notes with closed error categories and keep all existing checks", () => {
	const input = sampleInput("function list(){return orders}")
	const batch = fileBatches([input]).flat()
	const errors = new Map()
	function rejected(rows: unknown, reason: string): void {
		expect(parseFileNotes(batch, JSON.stringify(rows), errors).size).toBe(0)
		expect(errors.get(batch[0])).toBe(reason)
	}
	// Reject malformed fields and missing or duplicated units.
	const row = { id: 0, facts: [fact], leads: [] }
	rejected(null, "jsonArray")
	rejected([], "missingId")
	rejected([row, row], "duplicateId")
	rejected([{ ...row, facts: [] }], "declarations")
	rejected([{ ...row, facts: [{ ...fact, purpose: "a".repeat(481) }] }], "fields")
	// Keep invalid leads, placeholder strings and copied code out of the cache.
	const { symbol: _, ...local } = lead
	rejected([{ ...row, leads: [{ ...local, subject: "cleanup" }] }], "leadLocationOrType")
	rejected([{ ...row, facts: [{ ...fact, purpose: "private-server-abcd1234" }] }], "privateText")
	rejected([{ ...row, facts: [{ ...fact, purpose: "private-`server`-abcd1234" }] }], "privateText")
	rejected([{ ...row, facts: [{ ...fact, purpose: `${input.text} ••••` }] }], "privateText")
	expect(parseFileNotes(batch, JSON.stringify([row]), errors).size).toBe(1)
	expect(errors.size).toBe(0)
	// Accept a code fence only around the whole answer.
	const fencedAnswer = `\`\`\`json\n${JSON.stringify([row])}\n\`\`\``
	expect(parseFileNotes(batch, fencedAnswer).size).toBe(1)
	expect(parseFileNotes(batch, `${fencedAnswer}\nThis is a draft.`).size).toBe(0)
})

test("recover an early array close only between complete records and screen every recovered field", () => {
	const file = sampleInput("function list(){return orders}")
	const batch = fileBatches([file, file]).flat()
	const left = JSON.stringify([{ id: 0, facts: [fact], leads: [] }])
	const right = JSON.stringify({ id: 1, facts: [fact], leads: [] })
	const result = (row: string): ReturnType<typeof parseFileNotes> =>
		parseFileNotes(batch, [left, ",", row, "]"].join(""))
	// Refuse ambiguous records, missing delimiters and text outside the array.
	expect(result(right).size).toBe(2)
	expect(result(right.replace('"id":1', '"id":0')).size).toBe(0)
	expect(result(right.slice(0, -1)).size).toBe(0)
	expect(result(`${right} trailing`).size).toBe(0)
	// Reject unsafe prose and incorrect declarations even when the outer punctuation is repairable.
	expect([...result(right.replace(fact.purpose, "private-server-1234abcd")).keys()]).toEqual([0])
	expect([...result(right.replace('"line":1', '"line":9')).keys()]).toEqual([0])
})

test("locate comment checks and local permissions without caller information across kinds", async () => {
	const path = "api/visits.ts"
	const text = [
		"import { Router } from 'express'",
		"export const router = Router()",
		"// Membership is always checked before listing visits.",
		"export function list(user:string) { return user === 'staff' }",
		"router.get('/visits', list)",
	].join("\n")
	const files = new Map([[path, text]])
	const prompt = await fileReadPrompt(true)
	const samples = []
	for (const inspectionKind of ["performance", "quality", "security"] as const) {
		const source = await readInspectionSource({ files, inspectionKind, metrics: {} })
		const [input] = fileInputs(source, files, prompt, "opus")
		samples.push(input?.digest)
		// Require a typed hint at the comment and one at the implementation.
		expect(input?.hints).toContainEqual(expect.objectContaining({ findingType: "moduleNamingAndComments", line: 3 }))
		expect(input?.hints).toContainEqual(expect.objectContaining({ findingType: "missingAuthorization", line: 4 }))
	}
	expect(new Set(samples).size).toBe(1)
})

test("hint at a delegated lookup without access to the imported package", async () => {
	const code = [
		"package entry",
		'import "example.com/api"',
		"func Names(c *api.Client, keys []string) {",
		" for _, k := range keys {",
		"  c.Load(k)",
		"  c.Reset()",
		" }",
		" c.Load(keys[0])",
		"}",
	].join("\n")
	const files = new Map([["users.go", code]])
	const source = await readInspectionSource({ files, inspectionKind: "quality", metrics: {} })
	const prompt = await fileReadPrompt(true)
	// Only the call consuming a different key for each item merits this hint.
	const [input] = fileInputs(source, files, prompt, "opus")
	expect(input?.hints.filter((hint) => hint.check === "checkPerItemClientCall")).toEqual([
		expect.objectContaining({ findingType: "nPlusOneQuery", line: 5 }),
	])
})
