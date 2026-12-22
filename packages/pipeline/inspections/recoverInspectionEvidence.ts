// Recover evidence without replaying model calls or importing a previous Inspection's cursor.
import { db } from "@carlnotes/db"
import { toInspectionCheckpointKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { inspectionReportedFindings, inspectionSteps } from "@carlnotes/db/schema/inspections"
import { getAttachmentBytes, listStoredObjectKeys } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"
import { decryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, desc, eq, like, or } from "drizzle-orm"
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
	const storedSteps = await db
		.select({ payload: inspectionSteps.payload })
		.from(inspectionSteps)
		.where(
			and(
				eq(inspectionSteps.inspectionId, inspectionId),
				eq(inspectionSteps.topicId, topicId),
				or(
					eq(inspectionSteps.stepKey, "cursor"),
					like(inspectionSteps.stepKey, "finding%"),
					like(inspectionSteps.stepKey, "step:%"),
				),
			),
		)
		.orderBy(desc(inspectionSteps.revision))

	// Prefer an exact stored checkpoint. Keep rejected private records out of the public report.
	const savedCursor = storedSteps
		.map((storedStep) => storedStep.payload as InspectionCheckpoint | null)
		.find(
			(savedCheckpoint) =>
				savedCheckpoint?.pass && (!savedCheckpoint.inspectionId || savedCheckpoint.inspectionId === inspectionId),
		)
	const archive = savedCursor ? undefined : await readArchivedCheckpoint(source)
	const checkpoint = savedCursor ?? archive?.checkpoint ?? null
	const reports = collectVerifiedReports(checkpoint, [...storedSteps, ...reportedFindings])
	return {
		checkpoint,
		reports,
		archivedSelectionHash: archive?.selectionHash,
		archiveReadFailed: archive?.readFailed,
		source: savedCursor
			? "steps"
			: checkpoint
				? "R2"
				: reportedFindings.length
					? "reports"
					: storedSteps.length
						? "steps"
						: "none",
	}
}

function collectVerifiedReports(
	checkpoint: InspectionCheckpoint | null,
	storedReports: { payload: unknown }[],
): VerifiedInspectionFinding[] {
	// Honor rejections from the last durable cursor.
	const excludedFingerprints = new Set(checkpoint?.excludedFindingFingerprints)
	const reports = new Map<string, VerifiedInspectionFinding>()
	for (const findingReport of [
		...(checkpoint?.pass.findings ?? []),
		...storedReports.map((storedReport) => storedReport.payload),
	]) {
		// Accept only a previously verified finding with its stable identity and citation.
		const verifiedFinding = findingReport as VerifiedInspectionFinding | null
		if (
			verifiedFinding?.fingerprint &&
			verifiedFinding.filePath &&
			verifiedFinding.findingType &&
			!excludedFingerprints.has(verifiedFinding.fingerprint) &&
			!reports.has(verifiedFinding.fingerprint)
		) {
			// Keep the cursor's evidence ahead of receipts in descending revision order.
			reports.set(verifiedFinding.fingerprint, verifiedFinding)
		}
	}
	return mergeInspectionEvidence([...reports.values()])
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
