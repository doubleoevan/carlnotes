// the finding work's coordination over a stubbed model: a pass resumes at its stored step and Budget, a reservation
// limits the pass and the architecture read, the architecture read follows a stopped pass and drops a risk place
// outside the tree, a checkpoint is read only by the Inspection that wrote it, an outage or a missing architecture
// cannot become a successful inspection, and the read tools and the architecture read mask a Cargo manifest by the
// repository's visibility
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspectionEstimates"
import { stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as spendReservations from "@carlnotes/models/spendReservations"
import type { PackageRepository } from "./dependencyAddresses"
import { findInspectionFindings } from "./findInspectionFindings"
import {
	findFixtureInspectionFindings,
	ORDERS_REPORT,
	readInspectionSubjects,
	readLoopRequestList,
	restoreInspectionFindingModel,
	SNAPSHOT_FILES,
	scriptTurns,
	sentRequests,
	stubInspectionFindingModel,
	TREE_ENTRIES,
	toLoopRequests,
	toReadAndFinishTurns,
	toReadFileTurn,
	toToolTurn,
} from "./findInspectionFindingsTestFixtures"
import {
	createMemoryCheckpointStore,
	createStoredCheckpointStore,
	type InspectionCheckpoint,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toArchitectureAndCheckLimitCents, toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { joinSourceReads } from "./inspectionSourceRead"
import * as evidenceMerge from "./mergeInspectionEvidence"
import { PRIVATE_REPOSITORY, PUBLIC_REPOSITORY } from "./packageRepositoryTestFixtures"
import * as architectureReads from "./readInspectionArchitecture"
import { hasCompleteRechecks } from "./recheckInspectionFindings"
import { toVerifiedTestFinding } from "./repositoryReaderTestFixtures"
import { prepareResume } from "./restoreInspectionCheckpoint"
import { readTestSource } from "./sourceReadTestFixtures"

// the stubbed model, which answers each loop request with the next scripted turn and the architecture read last
beforeEach(stubInspectionFindingModel)

// put every spy and the pool back
afterEach(restoreInspectionFindingModel)

test("a pass resumes at its stored step with its stored Budget and spend", async () => {
	// a checkpoint two steps in, with a Budget of $5 of which $4.50 is spent
	const checkpointStore = createMemoryCheckpointStore()
	const storedPass = { ...toFreshInspectionFindingPass(5), step: 2, spentDollars: 4.5 }
	const storedMessages = [{ role: "user" as const, content: "the task" }]
	await checkpointStore.write(
		{ pass: { ...storedPass, messages: storedMessages }, architecture: null, rechecks: null },
		0,
	)

	// a step of a dollar reaches the Budget, so the next step is the last and calls no tool
	scriptTurns([toToolTurn("listFolder", { path: "" }, 25_000), toStubTextTurn('{"riskPlaces": []}')])
	const findInspectionFindingsResult = await findFixtureInspectionFindings(53_000, checkpointStore)
	const loopRequests = toLoopRequests()
	expect(readLoopRequestList(0, "messages")[0]).toEqual(storedMessages[0])
	expect(loopRequests[1]?.tool_choice).toEqual({ type: "none" })
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect((await checkpointStore.read())?.pass.step).toBe(4)
})

test("resuming a completed pass retires a weaker report with the same evidence exactly once", async () => {
	// Save overlapping reports and an unrelated earlier exclusion as separate committed decisions.
	const checkpointStore = createMemoryCheckpointStore()
	const report = toVerifiedTestFinding({
		inspectionKind: "performance",
		report: ORDERS_REPORT,
		snapshotFiles: SNAPSHOT_FILES,
	})
	const other = toVerifiedTestFinding({
		inspectionKind: "performance",
		report: { ...ORDERS_REPORT, subject: "concurrencyAndJobs", findingType: "unboundedFanOut", severity: "low" },
		snapshotFiles: SNAPSHOT_FILES,
	})
	const pass = {
		...toFreshInspectionFindingPass(5),
		findings: [other, report],
		ending: { status: "finished" as const, riskPlaces: [] },
	}
	await checkpointStore.write({ pass, excludedFindingFingerprints: ["old"], architecture: null, rechecks: null }, 0)
	// Run the same checkpoint twice without another finding call.
	scriptTurns([])
	for (const turn of [1, 2]) {
		const result = await findFixtureInspectionFindings(53000, checkpointStore)
		expect(result.inspectionFindings, `resume ${turn}`).toMatchObject([
			{ fingerprint: report.fingerprint, qualityEvidence: { relatedSubjects: ["concurrencyAndJobs"] } },
		])
		expect((await checkpointStore.read())?.excludedFindingFingerprints).toEqual(["old", other.fingerprint])
	}
})

test("keep one private comparison reason across resumes when both findings survive", async () => {
	// checkpoint two verified diagnoses of the same line
	const checkpointStore = createMemoryCheckpointStore()
	const first = toVerifiedTestFinding({
		inspectionKind: "performance",
		report: ORDERS_REPORT,
		snapshotFiles: SNAPSHOT_FILES,
	})
	const other = toVerifiedTestFinding({
		inspectionKind: "performance",
		report: {
			...ORDERS_REPORT,
			subject: "concurrencyAndJobs",
			findingType: "unboundedFanOut",
			severity: "low",
			mechanism: "Starts work for all orders without a concurrency limit.",
		},
		snapshotFiles: SNAPSHOT_FILES,
	})
	const pass = {
		...toFreshInspectionFindingPass(5),
		findings: [first, other],
		ending: { status: "finished" as const, riskPlaces: [] },
	}
	await checkpointStore.write({ pass, architecture: null, rechecks: null }, 0)
	// check the returned result and the stored checkpoint independently
	scriptTurns([])
	for (const attempt of [1, 2]) {
		const result = await findFixtureInspectionFindings(53000, checkpointStore)
		expect(result.inspectionFindings).toHaveLength(2)
		expect(result.decisions, `attempt ${attempt}`).toMatchObject([
			{
				stage: "comparison",
				outcome: "separate",
				fingerprint: first.fingerprint,
				other: { fingerprint: other.fingerprint },
			},
		])
		expect(result.decisions?.[0]?.reason).toContain("negation")
		expect((await checkpointStore.read())?.pass.decisions).toEqual(result.decisions)
	}
})

test.each([600, 1030, 1031])(
	"a $515 quote recovers a finding pass after $%i of settled work",
	async (chargedDollars) => {
		// Resume under the original $1,030 admission, even if the checkpoint predates the last settlement.
		const checkpointStore = createMemoryCheckpointStore()
		const reservedCents = toInspectionReservationCents("performance", 51_500)
		const findingBudgetCents = toInspectionFindingPassBudgetCents("performance", reservedCents, 51_500)
		const pass = { ...toFreshInspectionFindingPass(findingBudgetCents / 100), step: 2, spentDollars: 599 }
		await checkpointStore.write({ pass, architecture: null, rechecks: null }, 0)
		// Only the funded read can make another finding request.
		scriptTurns(chargedDollars < 1030 ? toReadAndFinishTurns() : [])
		const result = await findInspectionFindings({
			inspectionKind: "performance",
			readerVersion: 1,
			reservedCents,
			findingBudgetCents,
			chargedDollars,
			checkpointStore,
			snapshotFiles: SNAPSHOT_FILES,
			sourceRead: readTestSource(SNAPSHOT_FILES),
			treeEntries: TREE_ENTRIES,
			repository: PRIVATE_REPOSITORY,
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
		})
		// Preserve prior charges and protect the finishing funds on either path.
		expect((await checkpointStore.read())?.pass.budgetDollars).toBe(1030)
		expect((await checkpointStore.read())?.pass.spentDollars).toBeGreaterThanOrEqual(chargedDollars)
		expect(result.passEnding).toBe(chargedDollars < 1030 ? "finished" : "stoppedAtBudget")
		expect(toLoopRequests()).toHaveLength(chargedDollars < 1030 ? 2 : 0)
	},
)

// a larger and a smaller limit of the Inspection before, and a turn that was charged before its worker died
test.each([
	[617, 0],
	[2, 0],
	[617, 2],
])(
	"an Inspection that continues one with a $%i limit counts from zero under its own, with $%i charged but not saved",
	async (earlierLimitDollars, unsavedDollars) => {
		// $469 spent by the one before, $0.71 of it on its architecture read, and $5 for the finding pass of the new one
		const checkpoint = {
			pass: { ...toFreshInspectionFindingPass(earlierLimitDollars), spentDollars: 469 },
			architecture: { read: architectureReads.EMPTY_ARCHITECTURE, dollars: 0.71, sharedLimitDollars: 2 },
			rechecks: null,
			guidanceDollars: 3,
		}
		prepareResume(checkpoint, { inheritedCents: 46_900, findingBudgetCents: 500 })
		const checkpointStore = createMemoryCheckpointStore()
		await checkpointStore.write(checkpoint, 0)
		scriptTurns(toReadAndFinishTurns())
		const { passEnding } = await findInspectionFindings({
			inspectionKind: "performance",
			readerVersion: 1,
			reservedCents: 3500,
			chargedDollars: unsavedDollars,
			checkpointStore,
			snapshotFiles: SNAPSHOT_FILES,
			sourceRead: readTestSource(SNAPSHOT_FILES),
			treeEntries: TREE_ENTRIES,
			repository: PRIVATE_REPOSITORY,
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
		})
		expect(passEnding).toBe("finished")

		// expect the new limits, and the earlier dollars as a record alone. the unsaved turn counts once, and the two turns
		// of this run cost less than a cent
		const savedCheckpoint = await checkpointStore.read()
		expect(savedCheckpoint?.pass).toMatchObject({ budgetDollars: 5, usage: { inheritedDollars: 469 } })
		expect(savedCheckpoint?.pass.spentDollars).toBeCloseTo(unsavedDollars)
		expect(savedCheckpoint?.architecture).toMatchObject({ dollars: 0, sharedLimitDollars: 15 })
	},
)

test("a smaller reservation limits a resumed finding pass", async () => {
	const store = createMemoryCheckpointStore()
	const pass = {
		...toFreshInspectionFindingPass(500),
		spentDollars: 5,
		step: 2,
		messages: [{ role: "user" as const, content: "the task" }],
	}
	await store.write({ pass, architecture: null, rechecks: null }, 0)
	scriptTurns([toStubTextTurn('{"riskPlaces": []}')])
	await findFixtureInspectionFindings(3500, store)
	expect(toLoopRequests()[0]?.tool_choice).toEqual({ type: "none" })
	expect((await store.read())?.pass.budgetDollars).toBe(5)
})

test("a pass stopped at its Budget is still followed by the architecture read", async () => {
	// a reservation of 3,100 cents gives a Budget of 100 cents, which one dollar's step reaches
	scriptTurns([toToolTurn("reportInspectionFinding", ORDERS_REPORT, 25_000), toStubTextTurn("{}")])
	const findInspectionFindingsResult = await findFixtureInspectionFindings(3100)
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect(sentRequests.filter((request) => !request.tools)).toHaveLength(1)
	expect(findInspectionFindingsResult.inspectionFindings).toHaveLength(1)
})

test("a paid turn missing from storage still counts against the pass budget", async () => {
	const findInspectionFindingsResult = await findInspectionFindings({
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(SNAPSHOT_FILES),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0.25 },
		modulePaths: ["apps/api"],
		reservedCents: 2600,
		chargedDollars: 1.25,
		checkpointStore: createMemoryCheckpointStore(),
	})
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect(toLoopRequests()).toHaveLength(0)
})

test("a smaller reservation limits a saved architecture read without repeating it", async () => {
	// a finished read and its architecture
	const store = createMemoryCheckpointStore()
	scriptTurns([toStubTextTurn("{}")])
	await findFixtureInspectionFindings(52500, store)
	const priorCalls = sentRequests.length

	// the saved checkpoint with guidance spend
	const saved = await store.read()
	if (!saved) {
		throw new Error("Missing architecture checkpoint")
	}
	await store.write({ ...saved, guidanceDollars: 0.4, isGuidanceIncomplete: true }, 0)

	// Reuse the read, but leave no allowance for field notes beyond the new reservation.
	await findFixtureInspectionFindings(1, store)
	expect(await store.read()).toMatchObject({
		architecture: { sharedLimitDollars: 0 },
		guidanceDollars: 0.4,
		isGuidanceIncomplete: true,
	})
	expect(sentRequests).toHaveLength(priorCalls)
})

test("the findings of a pass raise the saved limit, and never the architecture read's own limit", async () => {
	// 100 finished findings whose architecture read is still to be made
	const store = createMemoryCheckpointStore()
	const report = toVerifiedTestFinding({
		inspectionKind: "performance",
		report: ORDERS_REPORT,
		snapshotFiles: SNAPSHOT_FILES,
	})
	const pass = {
		...toFreshInspectionFindingPass(500),
		findings: Array.from({ length: 100 }, (_, findingIndex) => ({ ...report, fingerprint: `finding-${findingIndex}` })),
		ending: { status: "finished" as const, riskPlaces: [] },
	}
	// keep every finding apart, although they cite one line
	spyOn(evidenceMerge, "mergeInspectionEvidence").mockImplementation((reports) => reports)
	const readArchitecture = spyOn(architectureReads, "readInspectionArchitecture")
	await store.write({ pass, architecture: null, rechecks: null }, 0)
	await findFixtureInspectionFindings(53_000, store)
	expect(readArchitecture.mock.calls[0]?.[0].limitCents).toBe(500)
	expect((await store.read())?.architecture?.sharedLimitDollars).toBe(30)
})

test("keep risk places in the selected snapshot and drop other paths even if present in the tree", async () => {
	// risk places named before the file is read, then a read and a final message with no risk places
	const riskPlaces = [
		{ path: "apps/api/orders.ts", description: "the query the loop calls" },
		{ path: "packages/db/customers.ts", description: "an unselected path" },
	]
	scriptTurns([toStubTextTurn(JSON.stringify({ riskPlaces })), ...toReadAndFinishTurns()])
	await findFixtureInspectionFindings()
	const architecturePrompt = JSON.stringify(sentRequests.find((request) => !request.tools)?.messages)
	expect(architecturePrompt).toContain("apps/api/orders.ts: the query the loop calls")
	expect(architecturePrompt).not.toContain("packages/db/customers.ts")
})

test("a reservation of 12,000 cents gives a Budget of 9,000 and then a limit of 1,500 cents", () => {
	expect(toInspectionFindingPassBudgetCents("performance", 12_000)).toBe(9000)
	expect(toInspectionFindingPassBudgetCents("performance", 53_000)).toBe(50_000)
	const checkpoint = {
		pass: { ...toFreshInspectionFindingPass(90), spentDollars: 90 },
		architecture: null,
		rechecks: null,
	}
	expect(toArchitectureAndCheckLimitCents({ inspectionKind: "performance", reservedCents: 12_000, checkpoint })).toBe(
		1500,
	)
})

test("a checkpoint is read only by the Inspection that wrote it, and each row is charged its own calls", async () => {
	// an object store in memory, the Inspection's cost as the pool returns it, and the reservation
	const storedObjects = new Map<string, Uint8Array>()
	spyOn(store, "attachmentExists").mockImplementation(async (key) => storedObjects.has(key))
	spyOn(store, "getAttachmentBytes").mockImplementation(async (key) => storedObjects.get(key) ?? new Uint8Array())
	spyOn(store, "uploadAttachment").mockImplementation(async (key, bytes) => {
		storedObjects.set(key, bytes)
	})
	// Model the locked Inspection, each successful step claim and its resulting cost.
	const stepClaims = new Set<string>()
	const sentQueries = stubConnectionPool(({ text, values }) => {
		if (text.includes('from "inspections"') && text.includes("for update")) {
			return [["topic-1", "platform", "0", "running", "finding"]]
		}
		// Refuse a repeated legacy step even if the provider returned another invoice.
		if (text.includes('insert into "inspection_steps"')) {
			const key = values.find((value) => typeof value === "string" && value.startsWith("legacy:"))
			if (typeof key !== "string" || stepClaims.has(key)) {
				return []
			}
			stepClaims.add(key)
			return [[key]]
		}
		// return the active row so the test exercises the reservation update
		return text.includes("returning") ? [["1.000000", "running"]] : []
	})
	spyOn(spendReservations, "replaceUserSpendReservation").mockResolvedValue(undefined)

	// the first Topic's checkpoint, written by another row with $40 spent
	const toStore = (topicId: string, inspectionId: string): ReturnType<typeof createStoredCheckpointStore> => {
		const charge = { inspectionId, billedUserId: "owner-1", reservedCents: 53_000 }
		return createStoredCheckpointStore({ topicId, commitSha: "abc1234", modulePaths: ["apps/api"], charge })
	}
	const storedPass = { ...toFreshInspectionFindingPass(300), step: 3, spentDollars: 40 }
	const earlierCheckpoint: InspectionCheckpoint = { pass: storedPass, architecture: null, rechecks: null }
	await toStore("topic-1", "inspection-1").write({ ...earlierCheckpoint, pass: { ...storedPass, messages: [] } }, 0)
	expect(await toStore("topic-2", "inspection-9").read()).toBeNull()

	// a new row of the first Topic reads none either, and its cost writes hold its own calls alone
	expect(await toStore("topic-1", "inspection-2").read()).toBeNull()
	scriptTurns([toToolTurn("listFolder", { path: "" }), toStubTextTurn('{"riskPlaces": []}')])
	await findFixtureInspectionFindings(53_000, toStore("topic-1", "inspection-2"))

	// each cost write charges the new row
	const costWrites = sentQueries.filter(({ text }) => /"cost"\s*=\s*"inspections"\."cost"\s*\+/.test(text))
	const chargedDollars = costWrites.reduce((sum, { values }) => sum + Number(values[0]), 0)
	expect(costWrites.every(({ values }) => values.includes("inspection-2"))).toBe(true)
	expect(costWrites).toHaveLength(stepClaims.size)
	expect(chargedDollars).toBeGreaterThan(0)
	expect(chargedDollars).toBeLessThan(1)
})

test("a complete provider outage or cancellation cannot become a successful empty inspection", async () => {
	// no subject received a usable response
	stubInspectModel(async () => {
		throw Object.assign(new Error("model unavailable"), { status: 503 })
	})
	await expect(readInspectionSubjects("performance", createMemoryCheckpointStore())).rejects.toThrow(
		"model unavailable",
	)

	// cancellation wins even if the server responds with a recoverable error
	const controller = new AbortController()
	stubInspectModel(async () => {
		controller.abort(new Error("cancelled"))
		throw Object.assign(new Error("failed"), { status: 503 })
	})
	await expect(readInspectionSubjects("performance", createMemoryCheckpointStore(), controller.signal)).rejects.toThrow(
		"cancelled",
	)
})

test("a missing architecture response leaves a retryable partial read even when there are no earlier findings", async () => {
	// Only the architecture request fails after a complete finding pass.
	const checkpointStore = createMemoryCheckpointStore()
	stubInspectModel(async (request) => (request.tools ? toStubTextTurn("{}") : toStubTextTurn("invalid")))
	await findFixtureInspectionFindings(53000, checkpointStore)
	expect((await checkpointStore.read())?.architecture?.isArchitectureIncomplete).toBe(true)
	expect(
		await hasCompleteRechecks({
			inspectionKind: "performance",
			storedFindings: [],
			checkpointStore,
			reservedCents: 53000,
			snapshotFiles: SNAPSHOT_FILES,
			repository: PRIVATE_REPOSITORY,
			treeEntries: TREE_ENTRIES,
		}),
	).toBe(false)
})

test("the read tools and the architecture read show a private repository's Cargo servers as placeholders", async () => {
	for (const privateRequest of await sendCargoManifestRequests(PRIVATE_REPOSITORY)) {
		expect(privateRequest).toMatch(/https:\/\/github\.com\/path-[\da-f]{8}/)
		expect(privateRequest).toMatch(/https:\/\/private-server-[\da-f]{8}\/path-[\da-f]{8}/)
		expect(privateRequest).not.toMatch(/acme/)
	}

	// keep each address of a public repository
	for (const publicRequest of await sendCargoManifestRequests(PUBLIC_REPOSITORY)) {
		expect(publicRequest).toContain("https://github.com/acme/parcel-kit")
		expect(publicRequest).toContain("https://crates.acme.example/index")
	}
})

// run the finding work over a Cargo manifest alone, with no source reader's map. return the request that follows the
// pass's read of the manifest and the architecture read's request
async function sendCargoManifestRequests(packageRepository: PackageRepository): Promise<string[]> {
	// a manifest with a git dependency on github.com and a private registry, neither with a credential
	const manifestText = [
		"[dependencies]",
		'parcel-kit = { git = "https://github.com/acme/parcel-kit" }',
		'parcel-core = { version = "1", registry-index = "https://crates.acme.example/index" }',
	].join("\n")
	const snapshotFiles = new Map([["Cargo.toml", manifestText]])

	// read the manifest in the first step and finish in the second
	sentRequests.length = 0
	scriptTurns([toReadFileTurn("Cargo.toml"), toStubTextTurn('{"riskPlaces": []}')])
	await findInspectionFindings({
		repository: packageRepository,
		readerVersion: 1,
		inspectionKind: "performance",
		snapshotFiles,
		sourceRead: joinSourceReads([], snapshotFiles.keys()),
		treeEntries: [{ path: "Cargo.toml", size: manifestText.length }],
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53_000,
	})
	const manifestRequests = [toLoopRequests().at(-1), sentRequests.find((request) => !request.tools)]
	return manifestRequests.map((manifestRequest) => JSON.stringify(manifestRequest))
}
