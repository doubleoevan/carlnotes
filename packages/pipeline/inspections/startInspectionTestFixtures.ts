// the Inspection start tests' shared setup. the database is a stubbed connection pool over a few rows.
// the budget reads, the reservation and Temporal are spies
import { afterEach, beforeEach, expect, mock, spyOn } from "bun:test"
import * as authorization from "@carlnotes/db/authorization"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSelectionRow,
} from "@carlnotes/db/connectionPoolStub"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import * as inspectionEstimates from "@carlnotes/db/inspectionEstimates"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as spendReservations from "@carlnotes/models/spendReservations"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as temporalClient from "../temporalClient"
import type { InspectionReadQuote } from "./inspectionReadPreview"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { RepositoryReader } from "./repositoryReader"
import { startInspection } from "./startInspection"

// one inspection Topic of the owner, the Topic's estimate and the commit that its default branch is at
export const TOPIC_ID = "topic-1"
export const OWNER_ID = "owner"
const ESTIMATE_CENTS = 2400
const HEAD_COMMIT_SHA = "abc1234"

// the quote of the owner's confirmed full read of the head commit on the saved model
export const FULL_READ_QUOTE: InspectionReadQuote = {
	inspectionModel: "anthropicStandard",
	policyKey: inspectionPolicyKey("performance"),
	topicId: TOPIC_ID,
	ownerId: OWNER_ID,
	ownerFull: true,
	mode: "full",
	selection: toModulePathsHash(null, "performance"),
	commitSha: HEAD_COMMIT_SHA,
	alias: "fixture",
	estimateCents: ESTIMATE_CENTS,
	payer: "platform",
	platformHoldCents: 6600,
	customerHoldCents: 0,
	changedBytes: 100,
	totalBytes: 100,
	reasons: ["owner"],
	baseline: null,
}

// the confirmed incremental read of the same commit
export const INCREMENTAL_READ_QUOTE: InspectionReadQuote = {
	...FULL_READ_QUOTE,
	ownerFull: false,
	mode: "incremental",
	reasons: [],
}

// an Inspection row as the stub keeps it
type StubInspectionRow = {
	id: string
	billedUserId: string
	startedByUserId: string | null
	status: string
	failureReason: string | null
	// what the unchanged check reads of the row
	pinnedInspectionModel?: string | null
	commitSha: string | null
	modulePaths: string[] | null
	isPassStoppedAtBudget: boolean
	readReasons?: string[]
}

// whether the Inspection Repository has a read baseline, its pause and module paths and the Inspection rows.
// each test sets these values
export const stubbedTables: {
	hasReadBaseline: boolean
	pausedAt: string | null
	topicModulePaths: string[] | null
	inspectionRows: StubInspectionRow[]
} = { hasReadBaseline: false, pausedAt: null, topicModulePaths: null, inspectionRows: [] }

// the queries and the spies that each test reads
export let sentQueries: SentQuery[] = []
export let reserveSpy: ReturnType<typeof spyOn<typeof spendReservations, "reserveWholeUserSpend">>
export let releaseSpy: ReturnType<typeof spyOn<typeof spendReservations, "releaseUserSpendReservation">>
export let workflowSpy: ReturnType<typeof spyOn<typeof temporalClient, "startWorkflowOnce">>
export let unreservedSpy: ReturnType<typeof spyOn<typeof spendReservations, "loadUnreservedBudgetCents">>
export let cutoffSpy: ReturnType<typeof spyOn<typeof authorization, "loadMonthlyBudgetCutoffStatus">>
export let planSpy: ReturnType<typeof spyOn<typeof inspectionPlan, "hasInspectionPlan">>
export let spendControlSpy: ReturnType<typeof spyOn<typeof dailySpendCutoffs, "loadSpendControlSettings">>

// the speech model setting. one test empties this setting
const restoreEnvSettings = saveEnvSettings(["PODCAST_SPEECH_MODEL"])

// a reader whose default branch is at the head commit. the reader reads nothing else
const headReader = { readDefaultBranchCommit: async () => HEAD_COMMIT_SHA } as unknown as RepositoryReader

/**
 * Returns a succeeded Inspection row at the head commit with its module paths. The overrides change the row's fields.
 */
export function toSucceededRow(overrides: Partial<StubInspectionRow> = {}): StubInspectionRow {
	return {
		id: "succeeded-1",
		billedUserId: OWNER_ID,
		startedByUserId: null,
		status: "succeeded",
		failureReason: null,
		commitSha: HEAD_COMMIT_SHA,
		modulePaths: null,
		isPassStoppedAtBudget: false,
		...overrides,
	}
}

// the rows that the stubbed connection pool returns for each query that the start sends. the pool applies the writes
function toQueryRows({ text, values }: { text: string; values: unknown[] }): unknown[] {
	// the Inspection Repository
	if (text.startsWith("select") && text.includes('from "topic_repositories"')) {
		return [
			toSelectionRow(authorizedRepositoryColumns, {
				topicId: TOPIC_ID,
				ownerId: OWNER_ID,
				inspectionKind: "performance",
				inspectionModel: "anthropicStandard",
				githubRepositoryId: 42,
				githubOwner: "acme",
				githubName: "shop",
				defaultBranch: "main",
				repositoryVisibility: "public",
				modulePaths: stubbedTables.topicModulePaths,
				hasReadBaseline: stubbedTables.hasReadBaseline,
				inspectableBytes: 2_900_000,
				pausedAt: stubbedTables.pausedAt,
				pauseReason: stubbedTables.pausedAt ? "archived" : null,
			}),
		]
	}

	// Find the requested Inspection even when a projected expression binds its own parameters first.
	if (text.includes('from "inspections" left join "topic_repositories"') && text.includes('"inspection_payer"')) {
		return stubbedTables.inspectionRows
			.filter((inspectionRow) => inspectionRow.id === values.at(-1))
			.map((inspectionRow) => [
				inspectionRow.billedUserId,
				"platform",
				"performance",
				null,
				null,
				null,
				inspectionRow.status,
				null,
				0,
				null,
				false,
				false,
				false,
				inspectionRow.pinnedInspectionModel ?? null,
				"anthropicStandard",
				OWNER_ID,
			])
	}
	// the Inspection under way and the last succeeded Inspection
	if (text.startsWith("select") && text.includes('from "inspections"')) {
		const status = values.includes("succeeded") ? "succeeded" : "running"
		const matchingRows = stubbedTables.inspectionRows.filter((inspectionRow) => inspectionRow.status === status)
		return status === "running"
			? matchingRows.map((inspectionRow) => [inspectionRow.id])
			: matchingRows.map((inspectionRow) => [
					inspectionRow.commitSha,
					inspectionRow.modulePaths,
					inspectionRow.isPassStoppedAtBudget,
					inspectionRow.readReasons ?? null,
				])
	}

	// the insert
	if (text.startsWith('insert into "inspections"')) {
		return insertStubRow({ text, values })
	}

	return updateStubRow(text, values)
}
function updateStubRow(statementText: string, statementValues: unknown[]): unknown[] {
	// return the running row's id for the update that pins the Budget before the workflow starts
	if (
		statementText.startsWith('update "inspections" set "finding_budget_cents"') ||
		(statementText.includes('"finding_budget_cents" =') && statementText.includes('returning "id"'))
	) {
		const runningInspection = stubbedTables.inspectionRows.find(
			(inspectionRow) => inspectionRow.status === "running" && statementValues.includes(inspectionRow.id),
		)
		return runningInspection ? [[runningInspection.id]] : []
	}

	// a failed row
	if (statementText.startsWith('update "inspections"')) {
		const [status, failureReason] = statementValues as string[]
		const failedRow = stubbedTables.inspectionRows.find((inspectionRow) => inspectionRow.id === statementValues.at(-1))
		Object.assign(failedRow ?? {}, { status, failureReason })
		return []
	}
	return []
}

// the insert's row. the one-running index turns the insert into nothing while an Inspection is under way
function insertStubRow({ text, values }: SentQuery): unknown[] {
	// an Inspection under way
	if (stubbedTables.inspectionRows.some((inspectionRow) => inspectionRow.status === "running")) {
		return []
	}

	// pair each column with the value of its placeholder. a column that the insert leaves to its default has none
	const [, columnList = "", placeholderList = ""] = /\((.+?)\) values \((.+?)\)/.exec(text) ?? []
	const placeholders = placeholderList.split(", ")
	const insertedValues = new Map(
		columnList
			.split(", ")
			.map((columnName, columnIndex) => [columnName, values[Number(placeholders[columnIndex]?.slice(1)) - 1]]),
	)

	// the new running row
	const inspectionId = String(insertedValues.get('"id"'))
	const startedByUserId = insertedValues.get('"started_by_user_id"')
	stubbedTables.inspectionRows.push({
		...toSucceededRow(),
		id: inspectionId,
		billedUserId: String(insertedValues.get('"owner_id"')),
		startedByUserId: startedByUserId ? String(startedByUserId) : null,
		status: "running",
	})
	return [[inspectionId]]
}

/**
 * Stubs the connection pool and spies on every start's reads before each test. Undoes the whole setup after each test.
 */
export function stubInspectionStartForEachTest(): void {
	// the stubbed connection pool and spies that let every start through
	beforeEach(() => {
		stubbedTables.hasReadBaseline = false
		stubbedTables.pausedAt = null
		stubbedTables.topicModulePaths = null
		stubbedTables.inspectionRows = []
		sentQueries = stubConnectionPool((sentQuery) => {
			// return the locked row before applying any failure update
			if (
				sentQuery.text.startsWith('select "progress_revision", "upgrade_rows" from "inspections"') &&
				sentQuery.text.includes("for update")
			) {
				return [[null, null]]
			}
			return toQueryRows(sentQuery)
		})
		// use the configured speech model when estimating a recording
		Bun.env.PODCAST_SPEECH_MODEL = "gemini-speech"

		// the owner's plan, budget, and estimate
		planSpy = spyOn(inspectionPlan, "hasInspectionPlan").mockResolvedValue(true)
		cutoffSpy = spyOn(authorization, "loadMonthlyBudgetCutoffStatus").mockResolvedValue("allowed")
		unreservedSpy = spyOn(spendReservations, "loadUnreservedBudgetCents").mockResolvedValue(11_500)
		spyOn(inspectionEstimates, "loadInspectionEstimateCents").mockResolvedValue(ESTIMATE_CENTS)
		spendControlSpy = spyOn(dailySpendCutoffs, "loadSpendControlSettings").mockResolvedValue(
			dailySpendCutoffs.defaultSpendControlSettings(),
		)

		// the reservation, the workflow, and the status read
		reserveSpy = spyOn(spendReservations, "reserveWholeUserSpend").mockResolvedValue("reserved")
		releaseSpy = spyOn(spendReservations, "releaseUserSpendReservation").mockResolvedValue()
		workflowSpy = spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue()
		spyOn(temporalClient, "readWorkflowStatus").mockResolvedValue(null)
		spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	})

	// put the connection pool, the spies, and the speech model back
	afterEach(() => {
		restoreConnectionPool()
		mock.restore()
		restoreEnvSettings()
	})
}

/**
 * Starts the Inspection by hand as the owner or as the given user. A test passes the quote that this user confirmed,
 * which everybody but the owner needs.
 */
export function startManual(
	startedByUserId = OWNER_ID,
	readQuote?: InspectionReadQuote,
): ReturnType<typeof startInspection> {
	return startInspection({
		topicId: TOPIC_ID,
		trigger: "manual",
		startedByUserId,
		reader: headReader,
		quote: readQuote,
	})
}

/**
 * Checks that a start wrote no running row, reserved nothing and started no workflow.
 */
export function expectNothingWritten(): void {
	expect(stubbedTables.inspectionRows.filter((inspectionRow) => inspectionRow.status === "running")).toEqual([])
	expect(reserveSpy).not.toHaveBeenCalled()
	expect(workflowSpy).not.toHaveBeenCalled()
}
