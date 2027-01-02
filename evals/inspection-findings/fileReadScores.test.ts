import { afterEach, expect, mock, test } from "bun:test"
import { FINDING_TYPE_SUBJECTS } from "@carlnotes/contracts/inspectionKinds"
import { analyzeLeads } from "@carlnotes/pipeline/inspections/analyzeInspectionLeads"
import { toFreshInspectionFindingPass } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import {
	fileInputs,
	fileReadPrompt,
	type InspectionFileNote,
} from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { redactInspectionModelFiles } from "@carlnotes/pipeline/inspections/redactInspectionModelFiles"
import { fixtureLeads, scorePlant } from "./fileReadScores"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import { loadNamedFixture } from "./inspectionFixtures"
import evidence from "./readPlantEvidence.json"

afterEach(() => mock.restore())

// Keep fixture labels outside the map, the source reader and every model input.
async function prepare(name: string) {
	const { labels, repository, snapshotFiles, context } = await loadNamedFixture(name)
	const inspectionKind = labels.inspectionKind ?? "performance"
	const source = await readSnapshotSource({ snapshotFiles, inspectionKind })
	const modelFiles = redactInspectionModelFiles({
		selectionFiles: snapshotFiles,
		snapshotFiles,
		repository,
		inspectionKind: "security",
	})
	// Exercise the same declarations as the batch scorer.
	const inputs = fileInputs(source, modelFiles, await fileReadPrompt(true), "anthropicStandard")
	return { name, labels, source, snapshotFiles, context, modelFiles, inspectionKind, inputs }
}

test("retain every frozen plant and require real fixture lines in all 103 classifications", async () => {
	const fingerprints = new Set<string>()
	for (const name of new Set(evidence.map((row) => row.fixture))) {
		const fixture = await prepare(name)
		for (const plant of fixture.labels.plantedFindings) {
			// Fail closed when the map and read have no evidence.
			const row = scorePlant(fixture, plant, [], [])
			expect(row.delivered).toBe(false)
			fingerprints.add(plant.fingerprint)
		}
	}
	expect(fingerprints.size).toBe(103)
	expect(evidence.filter((row) => row.visibility === "visible in its own file")).toHaveLength(84)
}, 30000)

test("accept a nested whole-file lead and reject wrong type, path, kind and named function", async () => {
	const fixture = await prepare("quality-store")
	const plant = fixture.labels.plantedFindings.find((row) => row.filePath === "views/controls.tsx")
	if (!plant) {
		throw Error("Missing whole-file plant")
	}
	const lead = {
		kind: fixture.inspectionKind,
		path: plant.filePath,
		line: 2,
		symbol: "AdminAuditLog",
		findingType: plant.findingType,
	}
	expect(scorePlant(fixture, plant, [lead], [])).toMatchObject({ read: true, changed: true, delivered: false })
	// Keep read and delivery independent, even on a map rescue.
	const wrong = [
		{ ...lead, kind: "performance" as const },
		{ ...lead, path: "other.ts" },
		{ ...lead, findingType: "deadCode" as const },
	]
	expect(scorePlant(fixture, plant, wrong, [lead])).toMatchObject({ read: false, changed: false, delivered: true })
	const handler = await prepare("security-portal")
	const route = handler.labels.plantedFindings.find((row) => row.symbolName === "exportAllUsers")
	if (!route) {
		throw Error("Missing handler plant")
	}
	// A router line cannot earn the named handler's score.
	const registration = {
		...lead,
		path: route.filePath,
		kind: handler.inspectionKind,
		line: 26,
		symbol: "<module>",
		findingType: route.findingType,
	}
	expect(scorePlant(handler, route, [registration], [registration])).toMatchObject({ read: false, delivered: false })
})

const losses = [
	["quality-store", "checkout/amount.ts", "invoice/amount.ts", 2],
	["quality-store", "dispatch/hours.ts", "dispatch/hours.ts", 2],
	["quality-store", "audit/returns.ts", "AGENTS.md", 6],
	["quality-store", "library/browse.ts", "library/search.ts", 2],
	["worker-deploys", "src/jobs.js", "src/monitor.js", 3],
	["model-calls", "src/deadline.js", "src/deadline.js", 4],
	["library-loans", "src/routes/+page.svelte", "src/lib/LoanRow.svelte", 6],
] as const

for (const [name, filePath, peer, line] of losses) {
	test("deliver and verify " + name + " " + filePath + " without a model call", async () => {
		const fixture = await prepare(name)
		const { source, snapshotFiles, modelFiles, inspectionKind, labels, context } = fixture
		const notes = new Map<string, InspectionFileNote>()
		// Reproduce the local observation that originally reached the wrong subject.
		if (filePath === "dispatch/hours.ts") {
			notes.set(filePath, {
				facts: [],
				leads: [
					{
						line: 1,
						kind: "quality",
						strength: "weak",
						findingType: "staleDocumentation",
						subject: "conventions",
						symbol: "deliversOn",
						reason: "Source comment conflicts with return value",
					},
				],
			})
		}
		const pass = toFreshInspectionFindingPass(10)
		const leads = await fixtureLeads(fixture, notes, pass)
		const plant = labels.plantedFindings.find((row) => row.filePath === filePath && row.symbolName !== "startJobs")
		if (!plant) {
			throw Error("Missing plant")
		}
		// Require exact production kind, type, path, symbol and evidence.
		const lead = leads.find(
			(item) => item.path === filePath && item.findingType === plant.findingType && item.symbol === plant.symbolName,
		)
		if (!lead) {
			throw Error("Missing map lead")
		}
		expect(lead.symbol).toBe(plant.symbolName)
		expect(scorePlant(fixture, plant, [], [lead])).toMatchObject({ read: false, delivered: true })
		const site = { filePath: peer, symbolName: "<module>", startLine: line, endLine: line, focusLine: line }
		const report = {
			filePath,
			symbolName: lead.symbol,
			subject: FINDING_TYPE_SUBJECTS[lead.findingType],
			findingType: lead.findingType,
			startLine: lead.line,
			focusLine: lead.line,
			endLine: lead.line,
			// Use a synthetic assessment and real cited sites. Only the ordinary verifier can accept it.
			mechanism: lead.reason,
			fix: "Correct the behavior at the cited site.",
			impact: "medium",
			severity: "medium",
			isOnHotPath: false,
			fixEffort: plant.fixEffort,
			...(inspectionKind === "quality"
				? { relatedSites: [{ path: peer, line }], namingEvidence: "contradiction" }
				: { supportingSites: [site], controlCheckExplanation: "Checked both the site and control." }),
		}
		let calls = 0
		stubInspectModel(async (request) => {
			calls++
			expect(request.tools).toBeUndefined()
			expect(JSON.stringify(request.messages)).toContain(peer)
			return toStubTextTurn(JSON.stringify([{ id: 0, report }]))
		})
		// Verify the shipping report path, including module normalization and control locations.
		const files = new Map(source.map.files.map((file) => [file.path, file]))
		await analyzeLeads({
			group: [lead],
			files,
			system: "Verify",
			notes,
			decisions: {},
			options: {
				pass,
				context,
				snapshotFiles,
				modelFiles,
				sourceRead: source,
				inspectionKind,
				modulePaths: null,
				savePass: async () => {},
			},
		})
		expect(calls).toBe(1)
		expect(scoreInspectionFindings(labels, pass.findings).foundSymbols).toHaveLength(1)
		expect(pass.findings.map((row) => row.fingerprint)).toEqual([plant.fingerprint])
	})
}

test("keep separate weak reasons on a single line and carry the stronger priority", async () => {
	const fixture = await prepare("model-calls")
	const path = "src/deadline.js"
	const observed = {
		line: 5,
		kind: "performance",
		subject: "aiCalls",
		findingType: "unboundedModelSpend",
		strength: "weak",
		symbol: "solve",
	} as const
	// One mechanism repeats and another points to the same call for a different reason.
	const note = {
		facts: [],
		leads: [
			{ ...observed, reason: "Open loop" },
			{ ...observed, reason: "Missing allocation" },
			{ ...observed, strength: "strong" as const, reason: "Open loop" },
		],
	}
	const leads = await fixtureLeads(fixture, new Map([[path, note]]))
	const matches = leads.filter((item) => item.path === path && item.findingType === observed.findingType)
	expect(matches.map((item) => item.reason)).toEqual(["Open loop", "Missing allocation"])
	expect(matches.map((item) => item.strength)).toEqual(["strong", "weak"])
})

test("deliver a registered handler without awarding the registration a local hit", async () => {
	const fixture = await prepare("security-portal")
	const plant = fixture.labels.plantedFindings.find((row) => row.symbolName === "exportAllUsers")
	if (!plant) {
		throw Error("Missing handler")
	}

	// preserve the typed observation on the route in the immutable read
	const path = plant.filePath
	const registration = {
		kind: "security",
		subject: "accessControl",
		findingType: "missingAuthorization",
		symbol: "<module>",
		line: 26,
		strength: "weak",
		reason: "Check the registered handler",
	} as const
	const notes = new Map([[path, { facts: [], leads: [registration] }]])
	const delivered = await fixtureLeads(fixture, notes)

	// require the named declaration and preserve the original evidence
	expect(scorePlant(fixture, plant, [{ path, ...registration }], delivered)).toMatchObject({
		read: false,
		delivered: true,
	})
	expect(delivered.filter((lead) => lead.path === path)).toMatchObject([
		{
			symbol: plant.symbolName,
			line: 11,
			peers: [{ path, line: 26 }],
			strength: "weak",
		},
	])
	expect(notes.get(path)?.leads[0]?.line).toBe(26)

	// retain the module observation when the last argument is not a named local binding
	const text = fixture.snapshotFiles.get(path) ?? ""
	fixture.snapshotFiles.set(path, text.replace(", exportAllUsers)", ", handlers.exportAllUsers)"))
	const unresolved = await fixtureLeads(fixture, notes)
	expect(scorePlant(fixture, plant, [], unresolved).delivered).toBe(false)
	expect(unresolved.find((lead) => lead.path === path)?.line).toBe(26)
})

test("follow a range item to an imported HTTP method through its wrappers", async () => {
	const fixture = await prepare("freight-gateway/performance")
	const plant = fixture.labels.plantedFindings.find((row) => row.symbolName === "SumSurcharges")
	if (!plant) {
		throw Error("Missing range")
	}

	// require the map alone to recover a missing observation
	const delivered = await fixtureLeads(fixture, new Map())
	expect(scorePlant(fixture, plant, [], delivered)).toMatchObject({ read: false, delivered: true })
	const found = delivered.find((lead) => lead.path === plant.filePath && lead.findingType === plant.findingType)
	expect(found?.line).toBe(13)
	expect(found?.peers?.map((row) => row.line)).toEqual([50, 71])

	// do not infer remote work from a method name or an unrelated loop
	const text = fixture.snapshotFiles.get(plant.filePath) ?? ""
	for (const change of [
		text.replace("(ctx, lane)", "(ctx, fixed)"),
		text.replace("client.ReadSurcharge", "other.ReadSurcharge"),
		text.replace("for _, lane := range lanes {", "if len(lanes)>0 {"),
	]) {
		fixture.snapshotFiles.set(plant.filePath, change)
		const noMatch = await fixtureLeads(fixture, new Map())
		expect(scorePlant(fixture, plant, [], noMatch).delivered).toBe(false)
	}

	// leave the typed parameter alone and remove the transport call
	fixture.snapshotFiles.set(plant.filePath, text)
	const path = "rates/partner/client.go"
	fixture.snapshotFiles.set(
		path,
		(fixture.snapshotFiles.get(path) ?? "").replace("c.http.Do(request)", "local(request)"),
	)
	expect(scorePlant(fixture, plant, [], await fixtureLeads(fixture, new Map())).delivered).toBe(false)
})
