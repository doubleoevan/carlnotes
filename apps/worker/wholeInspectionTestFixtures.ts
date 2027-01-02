// the fixtures of the tests that run whole Inspections, one after another, on a disposable database. each one reads,
// checks and publishes as the workflow does
import { expect } from "bun:test"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import type { StoredCheckpointOptions } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { publishRecoveredInspection } from "@carlnotes/pipeline/inspections/inspectionPublication"
import { loadInspectionRow } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import type { FileRequest } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { eq } from "drizzle-orm"
import { toCheckReply, toRequestName } from "./findingCheckTestFixtures"
import { loadInspectionRepositoryBaseline } from "./inspectionFindingActivityTestFixtures"
import {
	seedSharedRead,
	startChecks,
	startFindingActivity,
	stubSharedReadServices,
} from "./parallelFileReadTestFixtures"

type FinishInspectionOptions = {
	passEnding?: string
	checksEnding?: "done" | "outage"
	// the gaps that the workflow adds because the check step did not run
	gapsWithoutChecks?: InspectionGap[]
}
type InspectionRow = typeof inspections.$inferSelect

// a response of the test, or nothing for the usual reply
type TestReply = Response | undefined
type ToFirstCommitReply = (request: FileRequest, inspectionId: string) => TestReply | Promise<undefined>
export type InspectFirstCommitOptions = FinishInspectionOptions & {
	toReply?: ToFirstCommitReply
	findingBudgetCents?: number
}

/**
 * Runs a full Inspection of the first commit and publishes its report.
 */
export async function inspectFirstCommit(
	options: StoredCheckpointOptions,
	snapshotFiles: Map<string, string>,
	{ toReply, findingBudgetCents, ...finishOptions }: InspectFirstCommitOptions = {},
): Promise<InspectionRow> {
	const { inspectionId } = options.charge
	await seedSharedRead(options, snapshotFiles, findingBudgetCents)
	stubSharedReadServices(
		snapshotFiles,
		async (request) => (await toReply?.(request, inspectionId)) ?? toCheckReply(request),
	)
	return finishInspection(inspectionId, finishOptions)
}

/**
 * Inspects a later commit on the last Inspection's read, and names each request with its file.
 */
export async function inspectNextCommit(
	options: StoredCheckpointOptions,
	snapshotFiles: Map<string, string>,
	{
		toReply,
		readMode = "incremental",
		commitSha = new Bun.CryptoHasher("sha1").update(JSON.stringify([...snapshotFiles])).digest("hex"),
		isReadStoredAsBaseline = true,
	}: {
		toReply?: (request: FileRequest) => TestReply
		readMode?: InspectionRow["readMode"]
		commitSha?: string
		// whether the next Inspection compares with this read
		isReadStoredAsBaseline?: boolean
	} = {},
): Promise<{ nextInspection: InspectionRow; requestNames: string[] }> {
	const inspectionId = crypto.randomUUID()
	await db.insert(inspections).values({
		id: inspectionId,
		topicId: options.topicId,
		billedUserId: options.charge.billedUserId,
		inspectionKind: options.inspectionKind ?? "performance",
		githubOwner: "sample",
		repositoryVisibility: "public",
		commitSha,
		trigger: "manual",
		progressRevision: 0,
	})
	// leave the read unbound, so that its plan decides the mode
	await seedSharedRead({ ...options, charge: { ...options.charge, inspectionId } }, snapshotFiles)
	await db.update(inspections).set({ readAlias: null }).where(eq(inspections.id, inspectionId))
	const { requests } = stubSharedReadServices(snapshotFiles, (request) => toReply?.(request) ?? toCheckReply(request))
	const nextInspection = await finishInspection(inspectionId)

	// expect the read mode, and the commit as the next baseline only if the read is stored
	expect(nextInspection.readMode).toBe(readMode)
	const { inspectedCommitSha } = await loadInspectionRepositoryBaseline(options.topicId)
	expect(inspectedCommitSha === commitSha).toBe(isReadStoredAsBaseline)
	return { nextInspection, requestNames: requests.map((request) => `${toRequestName(request)} ${request.file}`) }
}

/**
 * Stores an open issue that an earlier Inspection found and checked. Without other fields it checked other code.
 */
export async function storeEarlierFinding(
	{ topicId }: StoredCheckpointOptions,
	findingFields: Pick<typeof inspectionFindings.$inferInsert, "filePath"> &
		Partial<typeof inspectionFindings.$inferInsert>,
): Promise<typeof inspectionFindings.$inferSelect> {
	const [findingRow] = await db
		.insert(inspectionFindings)
		.values({
			topicId,
			fingerprint: findingFields.filePath,
			symbolName: "orders2",
			findingType: "unboundedQuery",
			startLine: 1,
			endLine: 1,
			focusLine: 1,
			mechanism: "Loads every order.",
			fix: "Use a page limit.",
			fixGuidance: "Add a page limit.",
			evidenceDigest: "of other code",
			impact: "high",
			lastSeenCommitSha: "a".repeat(40),
			symbolLinesHash: "of other code",
			...findingFields,
		})
		.returning()
	if (!findingRow) {
		throw new Error("Missing stored finding")
	}
	return findingRow
}

// run an Inspection's read and its checks, and publish the report as the workflow does
async function finishInspection(
	inspectionId: string,
	{ passEnding = "finished", checksEnding = "done", gapsWithoutChecks }: FinishInspectionOptions = {},
): Promise<InspectionRow> {
	expect(await startFindingActivity(inspectionId).passEnding).toBe(passEnding)
	if (!gapsWithoutChecks) {
		expect(await startChecks(inspectionId).ending).toBe(checksEnding)
	}
	let gaps = gapsWithoutChecks
	if (checksEnding === "outage") {
		// publish an interim report while the workflow waits for the provider, and the last one after an hour without it
		const interimReport = { inspectionId, interim: true, withoutComparison: true }
		expect(await publishRecoveredInspection({ ...interimReport, gaps: [{ reason: "provider" }] })).toBe("published")
		gaps = [{ reason: "outage" }, { reason: "recheck" }]
	}
	expect(await publishRecoveredInspection({ inspectionId, gaps })).toBe("published")
	return loadInspectionRow(inspectionId)
}
