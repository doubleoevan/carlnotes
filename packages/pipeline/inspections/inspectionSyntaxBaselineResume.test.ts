// the resume tests of a language that the source reader learned to parse. a deploy interrupts an incremental pass whose
// baseline read the language as lines, and the resumed pass charges nothing twice. every read runs on the fixture
// binary, which maps each file as lines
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
	toBaselineWithoutSyntax,
	toRepositoryRowWithBaseline,
	toStagedEvidence,
} from "./inspectionReadPlanTestFixtures"
import { publishInspectionStatus } from "./inspectionStages"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { restoreReaderTestSettings, TEST_PINNED_READ, useFixtureBinary } from "./sourceReadTestFixtures"

// a class of each language with a query and with parallel or queued work, which two Performance subjects read
const JAVA_SERVICE_TEXT = [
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
const PHP_SERVICE_TEXT = [
	"<?php",
	"",
	"namespace App\\Services;",
	"",
	"final class OrderService",
	"{",
	"\tpublic function listOrders(): array",
	"\t{",
	"\t\treturn DB::select('select id from orders');",
	"\t}",
	"",
	"\tpublic function closeOrders(array $orders): void",
	"\t{",
	"\t\tCloseOrders::dispatch($orders);",
	"\t}",
	"}",
	"",
].join("\n")
const CSHARP_SERVICE_TEXT = [
	"namespace Acme.Orders;",
	"",
	"public class OrderService(OrderContext context)",
	"{",
	"\tpublic List<Order> ListOrders()",
	"\t{",
	'\t\treturn context.Orders.FromSqlRaw("select id from orders").ToList();',
	"\t}",
	"",
	"\tpublic void CloseOrders(List<Order> orders)",
	"\t{",
	"\t\tParallel.ForEach(orders, CloseOrder);",
	"\t}",
	"}",
	"",
].join("\n")

const RUBY_SERVICE_TEXT = [
	"class OrderService",
	"\tdef list_orders",
	'\t\tOrder.find_by_sql("select id from orders")',
	"\tend",
	"",
	"\tdef close_orders(orders)",
	"\t\tCloseOrders.perform_later(orders)",
	"\tend",
	"end",
	"",
].join("\n")

// the last read's files with the class before the next commit changes its query. one large file keeps the change small
const CATALOG_PATH = "src/catalog.ts"
function toLastReadFiles(servicePath: string, serviceText: string, jobFile: [string, string]): Map<string, string> {
	return new Map([
		[CATALOG_PATH, `export const catalog = "${"x".repeat(20_000)}"\n`],
		[servicePath, serviceText.replace("select id", "select *")],
		jobFile,
	])
}

// the repository of each language: its last read's files, the class that the next commit changes and its baseline
const JAVA_SERVICE_PATH = "src/main/java/com/acme/orders/OrderService.java"
const PHP_SERVICE_PATH = "app/Services/OrderService.php"
const CSHARP_SERVICE_PATH = "src/Orders/OrderService.cs"
const RUBY_SERVICE_PATH = "app/services/order_service.rb"
const LATER_LANGUAGES = [
	...["vue", "svelte"].map((extension) => {
		// Change the query but keep the limits of the previous selection.
		const servicePath = `src/Orders.${extension}`
		const serviceText =
			'<script>async function listOrders(){return fetch("/orders?query=select id");}\nasync function closeOrders(orders){return Promise.all(orders.map(closeOrder));}</script>'
		return {
			languageName: extension,
			servicePath,
			serviceText,
			lastReadFiles: toLastReadFiles(servicePath, serviceText, [`src/Job.${extension}`, "<script>let job</script>"]),
			lineBasedLanguages: ["vue", "svelte"],
		}
	}),
	{
		languageName: "Java and Kotlin",
		servicePath: JAVA_SERVICE_PATH,
		serviceText: JAVA_SERVICE_TEXT,
		lastReadFiles: toLastReadFiles(JAVA_SERVICE_PATH, JAVA_SERVICE_TEXT, [
			"src/main/kotlin/com/acme/billing/InvoiceJob.kt",
			"package com.acme.billing\n\nclass InvoiceJob\n",
		]),
		lineBasedLanguages: ["java", "kotlin"],
	},
	{
		languageName: "PHP",
		servicePath: PHP_SERVICE_PATH,
		serviceText: PHP_SERVICE_TEXT,
		lastReadFiles: toLastReadFiles(PHP_SERVICE_PATH, PHP_SERVICE_TEXT, [
			"app/Jobs/InvoiceJob.php",
			"<?php\n\nnamespace App\\Jobs;\n\nfinal class InvoiceJob\n{\n}\n",
		]),
		lineBasedLanguages: ["php"],
	},
	{
		languageName: "C#",
		servicePath: CSHARP_SERVICE_PATH,
		serviceText: CSHARP_SERVICE_TEXT,
		lastReadFiles: toLastReadFiles(CSHARP_SERVICE_PATH, CSHARP_SERVICE_TEXT, [
			"src/Billing/InvoiceJob.cs",
			"namespace Acme.Billing;\n\npublic class InvoiceJob\n{\n}\n",
		]),
		lineBasedLanguages: ["csharp"],
	},
	{
		languageName: "Ruby",
		servicePath: RUBY_SERVICE_PATH,
		serviceText: RUBY_SERVICE_TEXT,
		lastReadFiles: toLastReadFiles(RUBY_SERVICE_PATH, RUBY_SERVICE_TEXT, [
			"app/jobs/invoice_job.rb",
			"class InvoiceJob\nend\n",
		]),
		lineBasedLanguages: ["ruby"],
	},
]
type LaterLanguage = (typeof LATER_LANGUAGES)[number]

// the files of the next commit, which changes the query of the class
function toNextCommitFiles({ lastReadFiles, servicePath, serviceText }: LaterLanguage): Map<string, string> {
	return new Map(lastReadFiles).set(servicePath, serviceText)
}

// an Inspection that the previous release confirmed as an incremental read of the next commit
const PINNED_INCREMENTAL_READ = {
	...TEST_PINNED_READ,
	readAlias: "fixture",
	inspectionKind: "performance",
	readReasons: [],
	findingBudgetCents: 3000,
	startedAt: new Date(),
} as PinnedInspectionRow

// the step and the dollars of the pass that the previous release stored
const STORED_PASS_STEP = 2
const STORED_SPENT_DOLLARS = 1

// put the connection pool, the spies and the reader settings back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreReaderTestSettings()
})

// stub the tables of a running incremental read whose Topic holds a baseline from before the language's support. the
// steps that the binding writes are kept by their step key
function stubRunningInspection(
	{ lastReadFiles, lineBasedLanguages }: LaterLanguage,
	stepPayloadsByKey: Map<string, unknown>,
): SentQuery[] {
	const earlierBaseline = toBaselineWithoutSyntax(lastReadFiles, lineBasedLanguages)
	return stubConnectionPool(({ text: queryText, values: queryValues }) => {
		// return the repository's row with the earlier baseline
		if (queryText.includes('from "topic_repositories"')) {
			return [toRepositoryRowWithBaseline({ readEvidence: earlierBaseline })]
		}
		// return no report gap for the running read
		if (queryText.includes("for update") && queryText.includes('"report_gaps"')) {
			return [[null]]
		}
		// return a row for the lock and the mode update of the running read
		if (queryText.includes("for update") || queryText.startsWith('update "inspections"')) {
			return [[PINNED_INCREMENTAL_READ.inspectionId]]
		}
		// keep the payload of a step that the binding writes
		const stepKey = ["read-selection", "full-replan"].find((bindingStepKey) => queryValues.includes(bindingStepKey))
		if (stepKey && queryText.startsWith('insert into "inspection_steps"')) {
			const sentPayload = queryValues
				.map(toPlainSentValue)
				.find((plainSentValue) => typeof plainSentValue === "object" && plainSentValue)
			stepPayloadsByKey.set(stepKey, sentPayload)
		}
		// return a stored step to the select of its key
		const stepPayload = stepKey && stepPayloadsByKey.get(stepKey)
		return stepPayload && queryText.startsWith("select") && queryText.includes('from "inspection_steps"')
			? [toSelectionRow({ payload: inspectionSteps.payload }, { payload: stepPayload })]
			: []
	})
}

// stub the model. each finding session reads the named files in one turn and then ends with no risk places
function stubFindingSessions(pathsToRead: string[]): Record<string, unknown>[] {
	// the architecture that the stubbed read returns
	const architectureReply = JSON.stringify({
		components: [{ name: "orders", role: "Serves orders.", filePaths: pathsToRead }],
		edges: [],
		groups: [{ name: "Requests", componentNames: ["orders"] }],
		riskPlaces: [],
	})
	const sentRequests: Record<string, unknown>[] = []
	stubInspectModel(async (modelRequest) => {
		sentRequests.push(modelRequest)
		// return the architecture to the read that binds no tools
		if (!modelRequest.tools) {
			return toStubTextTurn(architectureReply)
		}
		// end a session that has read its files
		if (hasReadFile(modelRequest)) {
			return toStubTextTurn('{"riskPlaces": []}')
		}
		const readFileTurns = pathsToRead.map((pathToRead) => toReadFileTurn(pathToRead))
		return { ...readFileTurns[0], content: readFileTurns.flatMap((readFileTurn) => readFileTurn.content ?? []) }
	})
	// keep the error reports quiet
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	spyOn(monitoring, "reportErrorName").mockImplementation(() => undefined)
	return sentRequests
}

// the pass that the previous release stored. the pass finished its first subject under the earlier policy key
function toStoredCheckpoint(): InspectionCheckpoint {
	const storedPass = {
		...toFreshInspectionFindingPass(30),
		step: STORED_PASS_STEP,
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
async function runFindingPassAndCheckCharges({
	readPlan,
	findingReadInputs,
	snapshotFiles,
	sentRequests,
}: {
	readPlan: InspectionReadPlan
	findingReadInputs: InspectionFindingReadInputs
	snapshotFiles: Map<string, string>
	sentRequests: Record<string, unknown>[]
}): Promise<Awaited<ReturnType<typeof findInspectionFindings>>> {
	const { checkpointStore, chargedDollars } = await createRecordingCheckpointStore()
	const findInspectionFindingsResult = await findInspectionFindings({
		inspectionKind: "performance",
		scopedReads: true,
		findingBudgetCents: PINNED_INCREMENTAL_READ.findingBudgetCents,
		readMode: findingReadInputs.readMode,
		shouldRestartFullRead: findingReadInputs.shouldRestartFullRead,
		selectedPaths: findingReadInputs.selectedPaths,
		excerpts: findingReadInputs.excerpts,
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readPlan,
		treeEntries: [...snapshotFiles].map(([snapshotPath, fileText]) => ({ path: snapshotPath, size: fileText.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 6000,
		chargedDollars: STORED_SPENT_DOLLARS,
		checkpointStore,
	})

	// expect the stored dollar once and one step for each new turn of a session
	const storedPass = (await checkpointStore.read())?.pass
	const newPassDollars = (storedPass?.spentDollars ?? 0) - STORED_SPENT_DOLLARS
	const sessionRequests = sentRequests.filter((modelRequest) => modelRequest.tools)
	expect(sessionRequests.length).toBeGreaterThan(0)
	expect(newPassDollars).toBeGreaterThan(0)
	expect(storedPass?.step).toBe(STORED_PASS_STEP + sessionRequests.length)

	// expect one write for each request to the model, and a sum of the new turns and the architecture read
	const chargedDollarTotal = chargedDollars.reduce((dollarTotal, stepDollars) => dollarTotal + stepDollars, 0)
	expect(chargedDollars.filter((stepDollars) => stepDollars > 0)).toHaveLength(sentRequests.length)
	expect(chargedDollarTotal).toBeCloseTo(newPassDollars + findInspectionFindingsResult.architectureDollars, 6)
	return findInspectionFindingsResult
}

test.each(LATER_LANGUAGES)(
	"$languageName: an incremental pass that pinned no selection is bound to a full read with reason baseline and continues",
	async (laterLanguage) => {
		useFixtureBinary()
		const snapshotFiles = toNextCommitFiles(laterLanguage)
		const stepPayloadsByKey = new Map<string, unknown>()
		const sentQueries = stubRunningInspection(laterLanguage, stepPayloadsByKey)
		const sentRequests = stubFindingSessions([...snapshotFiles.keys()])

		// expect a full read from the new replica. the read that is confirmed as incremental accepts it on the same model
		const readPlan = await planNextCommitRead({ snapshotFiles })
		expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
		expect(readPlan.isBaselineUnusable).toBe(true)
		await pinInspectionRead(PINNED_INCREMENTAL_READ, readPlan)
		await pinInspectionReadSelection(PINNED_INCREMENTAL_READ, readPlan)

		// bind the Inspection to the full read before any new step, because it has no pinned selection. it keeps the stored
		// step
		const findingReadInputs = await loadFindingReadInputs(PINNED_INCREMENTAL_READ, readPlan, STORED_PASS_STEP)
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
		expect(stepPayloadsByKey).toEqual(new Map([["full-replan", { throughStep: STORED_PASS_STEP }]]))

		// expect the pass to reopen every subject over the whole snapshot and to finish
		const findInspectionFindingsResult = await runFindingPassAndCheckCharges({
			readPlan,
			findingReadInputs,
			snapshotFiles,
			sentRequests,
		})
		expect(findInspectionFindingsResult.passEnding).toBe("finished")

		// expect the evidence under the policy key that the pass started with, which lists no later language
		await stageInspectionEvidence(PINNED_INCREMENTAL_READ, readPlan, findInspectionFindingsResult)
		expect(toStagedEvidence(sentQueries)).toMatchObject({
			policyKey: EARLIER_POLICY_KEY,
			syntaxLanguages: ["typescript", "tsx", "javascript", "go"],
		})
	},
)

test.each(LATER_LANGUAGES)(
	"$languageName: an incremental pass that pinned its selection finishes on the selection and keeps the Topic's baseline",
	async (laterLanguage) => {
		useFixtureBinary()
		// the first attempt pinned the changed class alone
		const snapshotFiles = toNextCommitFiles(laterLanguage)
		const pinnedSelection = { paths: [laterLanguage.servicePath], excerpts: [] }
		const stepPayloadsByKey = new Map<string, unknown>([["read-selection", pinnedSelection]])
		const sentQueries = stubRunningInspection(laterLanguage, stepPayloadsByKey)
		const sentRequests = stubFindingSessions(pinnedSelection.paths)

		// accept the new replica's full plan, and write neither the read mode nor another selection
		const readPlan = await planNextCommitRead({ snapshotFiles })
		expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
		await pinInspectionRead(PINNED_INCREMENTAL_READ, readPlan)
		await pinInspectionReadSelection(PINNED_INCREMENTAL_READ, readPlan)
		const findingReadInputs = await loadFindingReadInputs(PINNED_INCREMENTAL_READ, readPlan, STORED_PASS_STEP)
		expect(findingReadInputs).toEqual({
			readMode: "incremental",
			selectedPaths: pinnedSelection.paths,
			excerpts: new Map(),
			isBaselineLost: true,
		})
		expect(toTableUpdates(sentQueries, "inspections")).toEqual([])
		expect(stepPayloadsByKey).toEqual(new Map([["read-selection", pinnedSelection]]))

		// record the gap of a pass that lost its baseline, as the finding activity does before the pass goes on
		if (findingReadInputs.isBaselineLost) {
			await recordInspectionGap(PINNED_INCREMENTAL_READ.inspectionId, { reason: "baseline" })
		}
		const [reportGapUpdate, ...otherInspectionUpdates] = toTableUpdates(sentQueries, "inspections")
		expect(reportGapUpdate?.values.map(toPlainSentValue)).toContainEqual([{ reason: "baseline" }])
		expect(otherInspectionUpdates).toEqual([])

		// expect the pass to finish on the pinned class and to show the unchanged file to no model
		const findInspectionFindingsResult = await runFindingPassAndCheckCharges({
			readPlan,
			findingReadInputs,
			snapshotFiles,
			sentRequests,
		})
		expect(findInspectionFindingsResult.passEnding).toBe("finished")
		const finderRequestsText = JSON.stringify(sentRequests.filter((modelRequest) => modelRequest.tools))
		expect(finderRequestsText).toContain(laterLanguage.servicePath)
		expect(finderRequestsText).not.toContain(CATALOG_PATH)

		// expect the publication of a pass with no stored evidence to set the inspected commit and to keep the baseline
		const publicationQueries = stubConnectionPool(({ text: queryText }) =>
			queryText.startsWith('update "inspections"') ? [["anthropicPremium", null, [], null, null]] : [],
		)
		await db.transaction((transaction) => publishInspectionStatus(transaction, PINNED_INCREMENTAL_READ))
		const [repositoryUpdate] = toTableUpdates(publicationQueries, "topic_repositories")
		expect(repositoryUpdate?.text).toContain('"inspected_commit_sha"')
		expect(repositoryUpdate?.text).not.toContain('"read_baseline"')
	},
)
