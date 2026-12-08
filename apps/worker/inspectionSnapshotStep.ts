// a commit's snapshot stored inside an Inspection's activity: the archive is read while the heartbeat beats, and an
// archive past its limits fails with no retry and the failure type `archiveTooLarge`
import { ARCHIVE_TOO_LARGE_FAILURE_TYPE } from "@carlnotes/contracts/inspectionWork"
import { ArchiveTooLargeError } from "@carlnotes/pipeline/inspections/inspectionArchive"
import {
	type InspectionSnapshotOptions,
	storeInspectionSnapshot,
} from "@carlnotes/pipeline/inspections/inspectionSnapshot"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { ApplicationFailure } from "@temporalio/activity"
import { runWithHeartbeat } from "./activityHeartbeat"

/**
 * Stores a commit's snapshot unless it is already stored, heartbeating while the archive is read. An archive past its
 * limits fails with no retry and the failure type `archiveTooLarge`.
 */
export async function storeSnapshotWithHeartbeat(
	snapshotOptions: Omit<InspectionSnapshotOptions, "reader">,
): Promise<void> {
	try {
		await runWithHeartbeat(async () =>
			storeInspectionSnapshot({
				reader: await inspectionRepositoryReader(snapshotOptions.topicId),
				...snapshotOptions,
			}),
		)
	} catch (error) {
		// an archive past its limits is past them on every attempt
		if (error instanceof ArchiveTooLargeError) {
			throw ApplicationFailure.create({
				message: error.message,
				type: ARCHIVE_TOO_LARGE_FAILURE_TYPE,
				nonRetryable: true,
			})
		}
		throw error
	}
}
