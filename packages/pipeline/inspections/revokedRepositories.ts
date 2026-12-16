import { db } from "@carlnotes/db"
import {
	githubAppDeliveries as deliveries,
	githubRepositoryGrants as grants,
	inspectionRepositories,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import { pauseInspectionRepository } from "./inspectionRepositoryPause"
import { stopTopicInspection } from "./stopInspection"

// The signed webhook closes access in its transaction. The sweep handles slow purges and cancellation in bounded batches.
export async function finishRepositoryRevocations(signal: AbortSignal): Promise<void> {
	// read pending cleanup deliveries in order
	const pending = await db
		.select({ id: deliveries.id, topicIds: deliveries.cleanupTopicIds })
		.from(deliveries)
		.where(isNotNull(deliveries.cleanupTopicIds))
		.orderBy(deliveries.receivedAt)
		.limit(16)
	// bound the number of topics to process
	const jobs = pending
		.flatMap((row) => (row.topicIds ?? []).slice(0, 8).map((topicId) => ({ id: row.id, topicId })))
		.slice(0, 32)
	await runWithConcurrency(jobs, 4, async ({ id, topicId }) => {
		// check cancellation before cleanup
		signal.throwIfAborted()
		try {
			await finishRevocation(topicId)
			// Acknowledge only this Topic. Failed work stays on the delivery for a later sweep.
			await db
				.update(deliveries)
				.set({ cleanupTopicIds: sql`nullif(array_remove(${deliveries.cleanupTopicIds},${topicId}),'{}')` })
				.where(eq(deliveries.id, id))
		} catch {
			// report an incomplete revocation cleanup
			reportError(new Error("Repository cleanup incomplete"), "inspection", { topicId })
		}
	})
}

// Pin the running inspection before pausing. Never cancel a replacement started on a new grant.
async function finishRevocation(topicId: string): Promise<void> {
	const [revoked] = await db
		.select({ id: grants.id, generation: grants.generation, inspectionId: inspections.id })
		.from(inspectionRepositories)
		.innerJoin(grants, eq(grants.id, inspectionRepositories.githubGrantId))
		.leftJoin(
			inspections,
			and(eq(inspections.topicId, inspectionRepositories.topicId), eq(inspections.status, "running")),
		)
		.where(and(eq(inspectionRepositories.topicId, topicId), isNotNull(grants.revokedAt)))
	// skip repositories without a revocation
	if (!revoked) {
		return
	}
	// pause the repository and stop the inspection identified before the pause
	await pauseInspectionRepository({ topicId, pauseReason: "unavailable", revokedGrant: revoked })
	if (revoked.inspectionId) {
		await stopTopicInspection(topicId, revoked.inspectionId)
	}
}
