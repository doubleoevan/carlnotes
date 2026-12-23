// the Java and Kotlin resume tests. a deploy interrupts an incremental pass whose baseline read Java and Kotlin as
// lines. a pass that pinned no selection is bound to a full read with reason baseline and continues. a pass that
// pinned its selection finishes on the selection, records the baseline gap and leaves the Topic's baseline as it is.
// neither pass charges its stored spend or a turn twice. every read runs on the fixture binary, which maps each file
// as lines
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toSelectionRow,
	toTableUpdates,
} from "@carlnotes/db/connectionPoolStub"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import * as monitoring from "@carlnotes/server/monitoring"
import { findInspectionFindings } from "./findInspectionFindings"
import { hasReadFile, toReadFileTurn } from "./findInspectionFindingsTestFixtures"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpoint,
	type InspectionCheckpointStore,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { recordInspectionGap } from "./inspectionProgress"
import {
	type InspectionFindingReadInputs,
	loadFindingReadInputs,
	pinInspectionRead,
	pinInspectionReadSelection,
} from "./inspectionReadBinding"
import { type InspectionReadPlan, stageInspectionEvidence } from "./inspectionReadHistory"
import {
	EARLIER_POLICY_KEY,
	planNextCommitRead,
	toBaselineWithoutJvmSyntax,
	toRepositoryRowWithBaseline,
	toStagedEvidence,
} from "./inspectionReadPlanTestFixtures"
import { publishInspectionStatus } from "./inspectionStages"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { restoreReaderTestSettings, TEST_PINNED_READ, useFixtureBinary } from "./sourceReadTestFixtures"

// a Java class with a query and a loop over a stream, which two Performance subjects read
const ORDER_SERVICE_PATH = "src/main/java/com/acme/orders/OrderService.java"
const ORDER_SERVICE_TEXT = [
	"package com.acme.orders;",
	"",
	"public class OrderService {",
	"\tpublic List<Order> listOrders() {",
	'\t\treturn jdbc.query("select id from orders", orderRowMapper);',
	"\t}",
	"",
	"\tpublic void closeOrders(List<Order> orders) {",
	"\t\torders.parallelStream().forEach(this::closeOrder);",
	"\t}",
	"}",
	"",
].join("\n")

// the last read's files. a large file beside the class and its Kotlin caller keeps the change small
const CATALOG_PATH = "src/catalog.ts"
const LAST_READ_FILES = new Map([
	[CATALOG_PATH, `export const catalog = "${"x".repeat(20_000)}"\n`],
	[ORDER_SERVICE_PATH, ORDER_SERVICE_TEXT.replace("select id", "select *")],
	["src/main/kotlin/com/acme/billing/InvoiceJob.kt", "package com.acme.billing\n\nclass InvoiceJob\n"],
])
// the next commit changes the query of the class
const NEXT_COMMIT_FILES = new Map(LAST_READ_FILES).set(ORDER_SERVICE_PATH, ORDER_SERVICE_TEXT)
const TREE_ENTRIES = [...NEXT_COMMIT_FILES].map(([filePath, fileText]) => ({ path: filePath, size: fileText.length }))

// an Inspection that the release before confirmed as an incremental read of the next commit
const PINNED_INCREMENTAL_READ = {
	...TEST_PINNED_READ,
	readAlias: "fixture",
	inspectionKind: "performance",
	readReasons: [],
	findingBudgetCents: 3000,
	startedAt: new Date(),
} as PinnedInspectionRow

// the step and the dollars of the pass that the release before stored
const STORED_STEP = 2
const STORED_SPENT_DOLLARS = 1

// the architecture that the stubbed read returns
const ARCHITECTURE_REPLY = JSON.stringify({
	components: [{ name: "orders", role: "Serves orders.", filePaths: [ORDER_SERVICE_PATH] }],
	edges: [],
	groups: [{ name: "Requests", componentNames: ["orders"] }],
	riskPlaces: [],
})

// put the connection pool, the spies and the reader settings back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreReaderTestSettings()
})

// stub the tables of a running incremental read whose Topic holds a baseline from before Java and Kotlin support.
// the steps that the binding writes are kept by their step key
function stubRunningInspection(stepPayloadsByKey: Map<string, unknown>): SentQuery[] {
	const earlierBaseline = toBaselineWithoutJvmSyntax(LAST_READ_FILES)
	return stubConnectionPool(({ text, values }) => {
		// the repository's row with the earlier baseline
		if (text.includes('from "topic_repositories"')) {
			return [toRepositoryRowWithBaseline({ readEvidence: earlierBaseline })]
		}
		// the running read has no report gap yet
		if (text.includes("for update") && text.includes('"report_gaps"')) {
			return [[null]]
		}
		// the row lock and the mode update of the running read
		if (text.includes("for update") || text.startsWith('update "inspections"')) {
			return [[PINNED_INCREMENTAL_READ.inspectionId]]
		}
		// keep the payload of a step that the binding writes
		const stepKey = ["read-selection", "full-replan"].find((bindingStepKey) => values.includes(bindingStepKey))
		if (stepKey && text.startsWith('insert into "inspection_steps"')) {
			const sentPayload = values.map(toPlainSentValue).find((sentValue) => typeof sentValue === "object" && sentValue)
			stepPayloadsByKey.set(stepKey, sentPayload)
		}
		// return a stored step to the select of its key
		const stepPayload = stepKey && stepPayloadsByKey.get(stepKey)
		return stepPayload && text.startsWith("select") && text.includes('from "inspection_steps"')
			? [toSelectionRow({ payload: inspectionSteps.payload }, { payload: stepPayload })]
			: []
	})
}

// stub the model. each finding session reads the named files in one turn and then ends with no risk places
function stubFindingSessions(readPaths: string[]): Record<string, unknown>[] {
	const sentRequests: Record<string, unknown>[] = []
	stubInspectModel(async (modelRequest) => {
		sentRequests.push(modelRequest)
		// the architecture read binds no tools
		if (!modelRequest.tools) {
			return toStubTextTurn(ARCHITECTURE_REPLY)
		}
		// a session that has read its files ends
		if (hasReadFile(modelRequest)) {
			return toStubTextTurn('{"riskPlaces": []}')
		}
		const readFileTurns = readPaths.map((readPath) => toReadFileTurn(readPath))
		return { ...readFileTurns[0], content: readFileTurns.flatMap((readFileTurn) => readFileTurn.content ?? []) }
	})
	// keep the error reports quiet
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	spyOn(monitoring, "reportErrorName").mockImplementation(() => undefined)
	return sentRequests
}

// the pass that the release before stored. the pass finished its first subject under the earlier policy key
function toStoredCheckpoint(): InspectionCheckpoint {
	const storedPass = {
		...toFreshInspectionFindingPass(30),
		step: STORED_STEP,
		spentDollars: STORED_SPENT_DOLLARS,
		subjectIndex: 1,
	}
	storedPass.usage.policyKey = EARLIER_POLICY_KEY
	return { pass: storedPass, architecture: null, rechecks: null }
}

// a checkpoint store in memory that holds the stored pass and records the dollars that each later write charges
async function createRecordingCheckpointStore(): Promise<{
	checkpointStore: InspectionCheckpointStore
	chargedDollars: number[]
}> {
	const memoryCheckpointStore = createMemoryCheckpointStore()
	await memoryCheckpointStore.write(toStoredCheckpoint(), 0)
	const chargedDollars: number[] = []
	const checkpointStore: InspectionCheckpointStore = {
		read: memoryCheckpointStore.read,
		write: async (inspectionCheckpoint, stepDollars) => {
			chargedDollars.push(stepDollars)
			await memoryCheckpointStore.write(inspectionCheckpoint, stepDollars)
		},
	}
	return { checkpointStore, chargedDollars }
}

// run the finding pass from the stored pass over what the bound read gives it, and check the charges of the run.
// every request to the model is charged by one write, and the stored dollar by none
async function findAndCheckCharges(
	readPlan: InspectionReadPlan,
	findingReadInputs: InspectionFindingReadInputs,
	sentRequests: Record<string, unknown>[],
): Promise<Awaited<ReturnType<typeof findInspectionFindings>>> {
	const { checkpointStore, chargedDollars } = await createRecordingCheckpointStore()
	const findInspectionFindingsResult = await findInspectionFindings({
		inspectionKind: "performance",
		scopedReads: true,
		findingBudgetCents: PINNED_INCREMENTAL_READ.findingBudgetCents,
		readMode: findingReadInputs.readMode,
		shouldRestartFullRead: findingReadInputs.shouldRestartFullRead,
		selectedPaths: findingReadInputs.selectedPaths,
		excerpts: findingReadInputs.excerpts,
		snapshotFiles: NEXT_COMMIT_FILES,
		sourceRead: readPlan,
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 6000,
		chargedDollars: STORED_SPENT_DOLLARS,
		checkpointStore,
	})

	// the pass kept the stored dollar once and counted one step for each new turn of a session
	const storedPass = (await checkpointStore.read())?.pass
	const newPassDollars = (storedPass?.spentDollars ?? 0) - STORED_SPENT_DOLLARS
	const sessionRequests = sentRequests.filter((modelRequest) => modelRequest.tools)
	expect(sessionRequests.length).toBeGreaterThan(0)
	expect(newPassDollars).toBeGreaterThan(0)
	expect(storedPass?.step).toBe(STORED_STEP + sessionRequests.length)

	// one write charged each request to the model, and the writes add up to the new turns and the architecture read
	const chargedDollarTotal = chargedDollars.reduce((dollarTotal, stepDollars) => dollarTotal + stepDollars, 0)
	expect(chargedDollars.filter((stepDollars) => stepDollars > 0)).toHaveLength(sentRequests.length)
	expect(chargedDollarTotal).toBeCloseTo(newPassDollars + findInspectionFindingsResult.architectureDollars, 6)
	return findInspectionFindingsResult
}

test("an incremental pass that pinned no selection is bound to a full read with reason baseline and continues", async () => {
	useFixtureBinary()
	const stepPayloadsByKey = new Map<string, unknown>()
	const sentQueries = stubRunningInspection(stepPayloadsByKey)
	const sentRequests = stubFindingSessions([...NEXT_COMMIT_FILES.keys()])

	// the new replica plans a full read, which the read confirmed as incremental accepts on the same model
	const readPlan = await planNextCommitRead(NEXT_COMMIT_FILES)
	expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(readPlan.isBaselineUnusable).toBe(true)
	await pinInspectionRead(PINNED_INCREMENTAL_READ, readPlan)
	await pinInspectionReadSelection(PINNED_INCREMENTAL_READ, readPlan)

	// with no selection pinned the Inspection is bound to the full read before any new step, and the stored step is kept
	const findingReadInputs = await loadFindingReadInputs(PINNED_INCREMENTAL_READ, readPlan, STORED_STEP)
	expect(findingReadInputs).toEqual({
		readMode: "full",
		selectedPaths: undefined,
		excerpts: undefined,
		isBaselineLost: false,
		shouldRestartFullRead: true,
	})
	const [readModeUpdate, ...otherInspectionUpdates] = toTableUpdates(sentQueries, "inspections")
	expect(readModeUpdate?.values).toContain("full")
	expect(JSON.stringify(readModeUpdate?.values)).toContain("baseline")
	expect(otherInspectionUpdates).toEqual([])
	expect(stepPayloadsByKey).toEqual(new Map([["full-replan", { throughStep: STORED_STEP }]]))

	// the pass reopens every subject over the whole snapshot and finishes
	const findInspectionFindingsResult = await findAndCheckCharges(readPlan, findingReadInputs, sentRequests)
	expect(findInspectionFindingsResult.passEnding).toBe("finished")

	// the finished pass stages its evidence under the policy key that the pass started with, which lists neither language
	await stageInspectionEvidence(PINNED_INCREMENTAL_READ, readPlan, findInspectionFindingsResult)
	expect(toStagedEvidence(sentQueries)).toMatchObject({
		policyKey: EARLIER_POLICY_KEY,
		syntaxLanguages: ["typescript", "tsx", "javascript", "go"],
	})
})

test("an incremental pass that pinned its selection finishes on the selection and keeps the Topic's baseline", async () => {
	useFixtureBinary()
	// the first attempt pinned the changed class alone
	const pinnedSelection = { paths: [ORDER_SERVICE_PATH], excerpts: [] }
	const stepPayloadsByKey = new Map<string, unknown>([["read-selection", pinnedSelection]])
	const sentQueries = stubRunningInspection(stepPayloadsByKey)
	const sentRequests = stubFindingSessions(pinnedSelection.paths)

	// the new replica's full plan is accepted, and neither the read mode nor another selection is written
	const readPlan = await planNextCommitRead(NEXT_COMMIT_FILES)
	expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	await pinInspectionRead(PINNED_INCREMENTAL_READ, readPlan)
	await pinInspectionReadSelection(PINNED_INCREMENTAL_READ, readPlan)
	const findingReadInputs = await loadFindingReadInputs(PINNED_INCREMENTAL_READ, readPlan, STORED_STEP)
	expect(findingReadInputs).toEqual({
		readMode: "incremental",
		selectedPaths: pinnedSelection.paths,
		excerpts: new Map(),
		isBaselineLost: true,
	})
	expect(toTableUpdates(sentQueries, "inspections")).toEqual([])
	expect(stepPayloadsByKey).toEqual(new Map([["read-selection", pinnedSelection]]))

	// a pass that lost its baseline records the gap, as the finding activity does before the pass goes on
	if (findingReadInputs.isBaselineLost) {
		await recordInspectionGap(PINNED_INCREMENTAL_READ.inspectionId, { reason: "baseline" })
	}
	const [reportGapUpdate, ...otherInspectionUpdates] = toTableUpdates(sentQueries, "inspections")
	expect(reportGapUpdate?.values.map(toPlainSentValue)).toContainEqual([{ reason: "baseline" }])
	expect(otherInspectionUpdates).toEqual([])

	// the pass finishes on the pinned class and never shows the unchanged file
	const findInspectionFindingsResult = await findAndCheckCharges(readPlan, findingReadInputs, sentRequests)
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	const finderRequestsText = JSON.stringify(sentRequests.filter((modelRequest) => modelRequest.tools))
	expect(finderRequestsText).toContain(ORDER_SERVICE_PATH)
	expect(finderRequestsText).not.toContain(CATALOG_PATH)

	// the publication of a pass that stored no evidence sets the inspected commit and leaves the baseline as it is
	const publicationQueries = stubConnectionPool(({ text }) =>
		text.startsWith('update "inspections"') ? [[null, [], null, null]] : [],
	)
	await db.transaction((transaction) => publishInspectionStatus(transaction, PINNED_INCREMENTAL_READ))
	const [repositoryUpdate] = toTableUpdates(publicationQueries, "topic_repositories")
	expect(repositoryUpdate?.text).toContain('"inspected_commit_sha"')
	expect(repositoryUpdate?.text).not.toContain('"read_baseline"')
})
