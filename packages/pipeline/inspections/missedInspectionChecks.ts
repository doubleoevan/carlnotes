// what an Inspection left unchecked after it read every area to its end. the read still becomes the Topic's baseline, and
// the next Inspection makes the missed checks
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq, isNotNull } from "drizzle-orm"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { readInspectionProgress } from "./inspectionProgress"

// the gaps that leave the read itself whole. each one is a check that follows the read
const FOLLOW_UP_GAP_REASONS: ReadonlySet<InspectionGap["reason"]> = new Set([
	"recheck",
	"earlierRecheck",
	"guidance",
	"package",
])

/**
 * Checks that a report has gaps and that each one is a missed follow-up check, so that its read can be the baseline.
 */
export function hasOnlyFollowUpGaps(gaps: InspectionGap[] | null | undefined): boolean {
	return !!gaps?.length && gaps.every(({ reason }) => FOLLOW_UP_GAP_REASONS.has(reason))
}

// an Inspection that missed follow-up checks. its checkpoint shows which ones it made
export type InspectionWithMissedChecks = {
	readMode: (typeof inspections.$inferSelect)["readMode"]
	checkpoint: InspectionCheckpoint
}

/**
 * Returns the Inspection whose read is the Topic's baseline, or undefined if it made every follow-up check.
 */
export async function loadInspectionWithMissedChecks(topicId: string): Promise<InspectionWithMissedChecks | undefined> {
	// find the latest report at the baseline's commit that kept its read
	const [baselineInspection] = await db
		.select({ id: inspections.id, readMode: inspections.readMode, readReasons: inspections.readReasons })
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.status, "succeeded"),
				eq(inspections.commitSha, inspectionRepositories.inspectedCommitSha),
				isNotNull(inspections.readEvidence),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	if (!baselineInspection?.readReasons?.includes("incomplete")) {
		return undefined
	}

	// read the checks that it made. a checkpoint is deleted after 90 days, when the next read is a full one anyway
	const checkpoint = await readInspectionProgress(baselineInspection.id, topicId)
	return checkpoint ? { readMode: baselineInspection.readMode, checkpoint } : undefined
}
