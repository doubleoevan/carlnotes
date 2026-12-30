import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as proxy from "@carlnotes/models/litellmProxy"
import { discoverInspectionFiles } from "./discoverInspectionFiles"
import { toToolTurn } from "./findInspectionFindingsTestFixtures"
import { inspectFileLeads } from "./inspectFileLeads"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { readInspectionSource } from "./inspectionSourceReader"
import { npmLockRow, files as packageFiles, source as packageSource } from "./packageChangeTestFixtures"
import { restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

test.each([
	[
		"src/work.ts",
		"export function work() {return 1}",
		"api/route.ts",
		"import {work} from '../src/work'\nexport const GET = () => work()",
		"export const GET=()=>null",
	],
	[
		"Sources/App/Work.swift",
		"func work() -> Int {1}",
		"Sources/App/Route.swift",
		"func get() -> Int {work()}",
		"func get() -> Int {0}",
	],
])("bill %s once across three kinds, then only for the edited route", async (path, text, route, code, edited) => {
	useFixtureBinary()
	const deployment = spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	const fixturePair = { notes: new Map() }
	const files = new Map([
		[path, text],
		[route, code],
	])
	// Count physical inputs and accepted receipts, including a second kind's zero spend.
	const observed: number[] = []
	let dollars = 0
	stubInspectModel(async (request) => {
		const text = (request.messages as { content: string }[])[0]?.content
		const data = text?.split("\n").find((line) => line.startsWith('[{"id":'))
		if (!data) {
			throw Error("Missing reader inputs")
		}
		// Answer each numbered unit, recording actual batch sizes.
		const batch = JSON.parse(data) as { id: number; declarations: number[] }[]
		observed.push(batch.length)
		const rows = batch.map(({ id, declarations }) => ({
			id,
			leads: [],
			facts: declarations.map((line) => ({
				line,
				purpose: "Read the current value",
				operations: [],
				flows: [],
				packages: [],
			})),
		}))
		return toStubTextTurn(JSON.stringify(rows))
	})
	async function read(
		inspectionKind: "performance" | "quality" | "security",
		inspectionModel: "anthropicStandard" | "anthropicPremium" = "anthropicStandard",
	): Promise<ReturnType<typeof toFreshInspectionFindingPass>["usage"]> {
		const sourceRead = await readInspectionSource({ files, inspectionKind, metrics: {} })
		const pass = toFreshInspectionFindingPass(100)
		const context = { releases: [], pages: [], costDollars: 0 }
		const result = await withInspectionCalls(
			"fixture",
			"finder",
			() =>
				discoverInspectionFiles({
					fixturePair,
					inspectionKind,
					modelFiles: files,
					snapshotFiles: files,
					pass,
					context,
					sourceRead,
					modulePaths: null,
					savePass: async (_, cost) => {
						dollars += cost
					},
				}),
			async () => {},
			{ inspectionKind, inspectionModel },
		)
		// Never count an absent or unusable note as a cache hit.
		expect(result.notes.size).toBe(files.size)
		return pass.usage
	}
	// Change only the subject or kind and keep the original reader.
	expect((await read("performance")).writtenNotes).toBe(2)
	const spent = dollars
	expect(spent).toBeGreaterThan(0)
	expect((await read("quality")).reusedNotes).toBe(2)
	expect((await read("security")).reusedNotes).toBe(2)
	expect(dollars).toBe(spent)
	// Change the route alone and repeat the Full read.
	files.set(route, edited)
	expect((await read("performance")).writtenNotes).toBe(1)
	expect(observed).toEqual([2, 1])
	// Refuse even a complete non-Opus cache for Security.
	deployment.mockReturnValue("claude-fable-5-2")
	expect((await read("quality", "anthropicPremium")).writtenNotes).toBe(2)
	await expect(read("security")).rejects.toThrow("Security requires Opus")
	expect(observed).toEqual([2, 1, 2])
})

test("give a retry only the failed range and the validation rule, never the rejected text", async () => {
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	const files = new Map([
		["left.ts", "export const left = 1"],
		["right.ts", "export const right = 2"],
	])
	// Reject the second note for including a masked value into its explanation.
	const attempts: unknown[] = []
	stubInspectModel(async (request) => {
		const text = (request.messages as { content: string }[])[0]?.content ?? ""
		const line = text.split("\n").find((row) => row.startsWith('[{"id":'))
		expect(text).not.toContain("obsoleteAnswer")
		const data = JSON.parse(line ?? "[]") as { id: number; previousError?: string }[]
		attempts.push(data.map(({ id, previousError }) => [id, previousError]))
		// Answer the retry with the renumbered id.
		const rows = data.map(({ id }) => ({
			id,
			facts: [
				{ line: 1, operations: [], flows: [], packages: [], purpose: id === 1 ? "obsoleteAnswer ••••" : "Set a count" },
			],
			leads: [],
		}))
		return toStubTextTurn(JSON.stringify(rows))
	})
	// Keep the same price recorder, reader and retry count as the fixture path.
	const inspectionKind = "performance"
	const sourceRead = await readInspectionSource({ files, inspectionKind, metrics: {} })
	const options: Parameters<typeof discoverInspectionFiles>[0] = {
		inspectionKind,
		sourceRead,
		modelFiles: files,
		snapshotFiles: files,
		// Supply a fresh checkpoint with no prior paid work.
		pass: toFreshInspectionFindingPass(100),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		savePass: async () => {},
	}
	const result = await withInspectionCalls(
		"fixture",
		"finder",
		() => discoverInspectionFiles(options),
		async () => {},
		{ inspectionKind, inspectionModel: "anthropicStandard" },
	)
	// Assert that neither a sibling nor a rejected note was carried across.
	expect(result.notes.size).toBe(2)
	expect(attempts).toEqual([
		[
			[0, undefined],
			[1, undefined],
		],
		[[0, "privateText"]],
	])
})

test("cover a twice failed note with the ordinary finder and keep sample context outside discovery", async () => {
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	const path = "src/target.ts"
	const files = new Map([
		[path, "export const target = 1"],
		["src/context.ts", "export const contextOnly = 2"],
	])
	const inspectionKind = "performance"
	const sourceRead = await readInspectionSource({ files, inspectionKind, metrics: {} })
	// Have every applicable subject read its actual file before submitting a clean result.
	let attempts = 0
	let finderTurns = 0
	stubInspectModel(async (request) => {
		if (!request.tools) {
			attempts++
			expect(JSON.stringify(request.messages)).not.toContain("contextOnly")
			return toStubTextTurn("[]")
		}
		// Read the anchor with each separate subject.
		finderTurns++
		return finderTurns % 2 === 1 ? toToolTurn("readFile", { path }) : toStubTextTurn('{"riskPlaces":[]}')
	})
	// Keep caller context outside the selected read.
	const pair = { notes: new Map(), samplePaths: new Set([path]) }
	let dollars = 0
	const options: Parameters<typeof discoverInspectionFiles>[0] = {
		inspectionKind,
		sourceRead,
		modelFiles: files,
		snapshotFiles: files,
		pass: toFreshInspectionFindingPass(100),
		fixturePair: pair,
		scopedReads: true,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		savePass: async (_, cost) => {
			dollars += cost
		},
	}
	// Simulate a restart after two settled failures before the normal finder starts.
	const result = await withInspectionCalls(
		"fixture",
		"finder",
		async () => {
			await discoverInspectionFiles(options)
			return inspectFileLeads(options)
		},
		async () => {},
		{ inspectionKind, inspectionModel: "anthropicStandard", fixtureAnalyzer: "anthropicStandard" },
	)
	// Check the combined coverage and price without a fabricated note.
	expect(attempts).toBe(2)
	expect(finderTurns).toBeGreaterThan(0)
	expect(pair.notes.size).toBe(0)
	expect(result.coveredPaths).toEqual([path])
	expect(result.ending?.status).toBe("finished")
	expect(result.spentDollars).toBeCloseTo(dollars, 8)
	expect(result.usage.analysisMicros).toBeGreaterThan(0)
})

test("credit the ordinary package finder after two settled note failures without hiding an unread path", async () => {
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	const inspectionKind = "upgrades"
	const sourceRead = await readInspectionSource({ files: packageFiles, inspectionKind, metrics: {} })
	const attempts = mock(async () => toStubTextTurn("[]"))
	stubInspectModel(attempts)
	const loadPackageEvidence = mock(async () => ({ ...packageSource, changes: [] }))
	// Run the normal package check against the same metadata and source map.
	async function inspect(unreadPaths: string[]): Promise<ReturnType<typeof toFreshInspectionFindingPass>> {
		return withInspectionCalls(
			"fixture",
			"finder",
			() =>
				inspectFileLeads({
					inspectionKind,
					sourceRead: { ...sourceRead, unreadPaths },
					modelFiles: packageFiles,
					snapshotFiles: packageFiles,
					pass: toFreshInspectionFindingPass(100),
					scopedReads: true,
					context: { releases: [], pages: [], costDollars: 0 },
					modulePaths: null,
					savePass: async () => {},
					packageChangeRead: {
						isPrivate: false,
						metadata: new Map([npmLockRow]),
						loadPackageEvidence,
						save: async () => {},
					},
				}),
			async () => {},
			{ inspectionKind, inspectionModel: "anthropicStandard", fixtureAnalyzer: "anthropicStandard" },
		)
	}
	// Require actual package work and both failed attempts before credit.
	const complete = await inspect([])
	expect(attempts).toHaveBeenCalledTimes(2)
	expect(loadPackageEvidence).toHaveBeenCalled()
	expect(complete.ending?.status).toBe("finished")
	expect(complete.unfinishedSubjects).toEqual([])
	expect(new Set(complete.coveredPaths)).toEqual(new Set(packageFiles.keys()))
	// Refuse coverage when the source reader skipped an actual file.
	const partial = await inspect(["src/export.ts"])
	expect(partial.ending?.status).toBe("partial")
	expect(partial.coveredPaths).not.toContain("src/export.ts")
	expect(partial.unfinishedSubjects).toContain("stackHealth")
})
