// Recover evidence without replaying model calls or importing a previous Inspection's cursor.
import { db } from "@carlnotes/db"
import { toInspectionCheckpointKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { inspectionReportedFindings, inspectionSteps } from "@carlnotes/db/schema/inspections"
import { getAttachmentBytes, listStoredObjectKeys } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"
import { decryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, desc, eq, gt, like, lt, or } from "drizzle-orm"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { readInspectionProgress } from "./inspectionProgress"
import { mergeInspectionEvidence } from "./mergeInspectionEvidence"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

type InspectionEvidenceSource = { inspectionId: string; topicId: string; commitSha: string }

type RecoveredInspectionEvidence = {
	checkpoint: InspectionCheckpoint | null
	reports: VerifiedInspectionFinding[]
	source: string
	archivedSelectionHash?: string
	archiveReadFailed?: boolean
}

/**
 * Recovers verified findings from the settled cursor, stored reports or archived checkpoints.
 */
export async function recoverInspectionEvidence(
	source: InspectionEvidenceSource,
): Promise<RecoveredInspectionEvidence> {
	const { inspectionId, topicId } = source
	const progress = await readInspectionProgress(inspectionId, topicId).catch((error) => {
		reportError(error, "inspection", { step: "cursor" })
		return null
	})
	// Trust settled exclusions over the raw rows.
	if (progress) {
		return { checkpoint: progress, reports: progress.pass.findings, source: "cursor" }
	}

	// Recover verified issues from private rows when the conversation is missing.
	const reportedFindings = await db
		.select({ payload: inspectionReportedFindings.payload })
		.from(inspectionReportedFindings)
		.where(
			and(eq(inspectionReportedFindings.inspectionId, inspectionId), eq(inspectionReportedFindings.topicId, topicId)),
		)
	const { savedCursor, stepFindings, hasSteps } = await recoverStoredSteps(source)
	// Read the archive only after releasing the database connection.
	const archive = savedCursor ? undefined : await readArchivedCheckpoint(source)
	const checkpoint = savedCursor ?? archive?.checkpoint ?? null
	return {
		checkpoint,
		reports: collectVerifiedReports(checkpoint, stepFindings, reportedFindings),
		archivedSelectionHash: archive?.selectionHash,
		archiveReadFailed: archive?.readFailed,
		source: savedCursor
			? "steps"
			: checkpoint
				? "R2"
				: reportedFindings.length
					? "reports"
					: hasSteps
						? "steps"
						: "none",
	}
}

function collectVerifiedReports(
	checkpoint: InspectionCheckpoint | null,
	stepFindings: Map<string, VerifiedInspectionFinding>,
	reportedFindings: { payload: unknown }[],
) {
	const reports = new Map<string, VerifiedInspectionFinding>()
	// Give the selected checkpoint priority over step receipts and individual reports.
	for (const finding of checkpoint?.pass.findings ?? []) {
		keepFirstFinding(reports, finding)
	}
	for (const finding of stepFindings.values()) {
		keepFirstFinding(reports, finding)
	}
	// Fill any gaps from individual reports, then apply the settled exclusions.
	for (const { payload } of reportedFindings) {
		keepFirstFinding(reports, payload)
	}
	for (const fingerprint of checkpoint?.excludedFindingFingerprints ?? []) {
		reports.delete(fingerprint)
	}
	return mergeInspectionEvidence([...reports.values()])
}

// Retain the first valid receipt for each fingerprint in descending revision order.
function keepFirstFinding(reports: Map<string, VerifiedInspectionFinding>, payload: unknown) {
	const finding = payload as VerifiedInspectionFinding | null
	if (finding?.fingerprint && finding.filePath && finding.findingType && !reports.has(finding.fingerprint)) {
		reports.set(finding.fingerprint, finding)
	}
}

const STEP_PAGE_SIZE = 50

function toSavedCursor(payload: unknown, inspectionId: string) {
	const checkpoint = payload as InspectionCheckpoint | null
	return checkpoint?.pass && (!checkpoint.inspectionId || checkpoint.inspectionId === inspectionId)
		? checkpoint
		: undefined
}

async function recoverStoredSteps({ inspectionId, topicId }: InspectionEvidenceSource) {
	return db.transaction(
		async (transaction) => {
			const { revision, stepKey, payload } = inspectionSteps
			const stepFindings = new Map<string, VerifiedInspectionFinding>()
			let savedCursor: InspectionCheckpoint | undefined
			let cursor: { revision: number; stepKey: string } | undefined
			// Break revision ties by the unique key within the Inspection.
			while (true) {
				const after = cursor
					? or(lt(revision, cursor.revision), and(eq(revision, cursor.revision), gt(stepKey, cursor.stepKey)))
					: undefined
				// Read only receipt keys in this Inspection and Topic.
				const page = await transaction
					.select({ revision, stepKey, payload })
					.from(inspectionSteps)
					.where(
						and(
							eq(inspectionSteps.inspectionId, inspectionId),
							eq(inspectionSteps.topicId, topicId),
							or(eq(stepKey, "cursor"), like(stepKey, "finding%"), like(stepKey, "step:%")),
							after,
						),
					)
					.orderBy(desc(revision), stepKey)
					.limit(STEP_PAGE_SIZE)
				// Keep one checkpoint and the first finding receipts. Drop every other payload with the page.
				for (const row of page) {
					savedCursor ??= toSavedCursor(row.payload, inspectionId)
					// Advance on every row, including an invalid or duplicate payload.
					keepFirstFinding(stepFindings, row.payload)
					cursor = { revision: row.revision, stepKey: row.stepKey }
				}
				// Distinguish an empty history from steps that contained no valid reports.
				if (page.length < STEP_PAGE_SIZE) {
					return { savedCursor, stepFindings, hasSteps: !!cursor }
				}
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

// Recognize earlier cache keys by their pinned commit.
async function readArchivedCheckpoint({ inspectionId, topicId, commitSha }: InspectionEvidenceSource): Promise<{
	checkpoint?: InspectionCheckpoint
	selectionHash?: string
	readFailed: boolean
}> {
	let readFailed = false
	const checkpointPrefix = `${toInspectionCheckpointKeyPrefix(topicId) + commitSha}/`
	// Let database evidence survive an unavailable object listing.
	const checkpointKeys = await runWithRetries({
		attempts: 2,
		delayMs: 200,
		runAttempt: () => listStoredObjectKeys(checkpointPrefix),
	}).catch((error) => {
		readFailed = true
		reportError(error, "inspection", { step: "recovery" })
		return []
	})
	const checkpointRevision = (checkpointKey: string): number => Number(checkpointKey.split(".").at(-2)) || 0
	for (const checkpointKey of checkpointKeys.sort(
		(firstKey, secondKey) => checkpointRevision(secondKey) - checkpointRevision(firstKey),
	)) {
		// Check the identity inside the encrypted object even for a matching path.
		try {
			const checkpointBytes = decryptPrivateBytes(
				await runWithRetries({ attempts: 2, delayMs: 200, runAttempt: () => getAttachmentBytes(checkpointKey) }),
			)
			const checkpoint = JSON.parse(new TextDecoder().decode(checkpointBytes)) as InspectionCheckpoint
			if (checkpoint.inspectionId === inspectionId && checkpoint.pass) {
				return { checkpoint, selectionHash: checkpointKey.slice(checkpointPrefix.length).split(".")[0], readFailed }
			}
		} catch (error) {
			// Keep trying older revisions and retry missing evidence on the next migration.
			readFailed = true
			reportError(error, "inspection", { step: "recovery" })
		}
	}
	return { readFailed }
}
