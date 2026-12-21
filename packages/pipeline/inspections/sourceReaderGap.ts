// the reader gap of an Inspection and the step that marks a read the source reader could not map
import { db } from "@carlnotes/db"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { recordInspectionGap } from "./inspectionProgress"
import type { PinnedInspectionRow } from "./pinnedInspection"

// the step key of a degraded read
const DEGRADED_SOURCE_READ_STEP_KEY = "source-reader-degraded"

/**
 * Records the files that the source reader could not read as one reader gap. A degraded read also writes its step
 * once for each Inspection. The plan read and the snapshot reads share the step, so the first of them reports the
 * failure by name and never its message, which can quote a path.
 */
export async function recordSourceReaderGap(
	{ inspectionId, topicId }: Pick<PinnedInspectionRow, "inspectionId" | "topicId">,
	unreadPaths: string[],
	readerFailure: Error | undefined,
): Promise<void> {
	// name the unread files on the report
	if (unreadPaths.length) {
		await recordInspectionGap(inspectionId, { reason: "reader", items: unreadPaths })
	}
	if (!readerFailure) {
		return
	}

	// write the step once for each Inspection. a later read finds the step and writes nothing
	const [degradedSourceReadStep] = await db
		.insert(inspectionSteps)
		.values({ inspectionId, topicId, revision: 0, stepKey: DEGRADED_SOURCE_READ_STEP_KEY, payload: true })
		.onConflictDoNothing()
		.returning({ key: inspectionSteps.stepKey })

	// report the failure only from the read that wrote the step
	if (degradedSourceReadStep) {
		reportErrorName(readerFailure, "inspection", { read: "sourceReader" })
	}
}
