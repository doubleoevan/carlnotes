import { db } from "@carlnotes/db"
import {
	githubAppDeliveries as deliveries,
	githubRepositoryGrants as grants,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, or, sql } from "drizzle-orm"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { pauseInspectionRepository, sendInspectionRepositoryNotice } from "./inspectionRepositoryPause"
import { type RepositoryMetadata, RepositoryReadError, type RepositoryReader } from "./repositoryReader"
import { stopTopicInspection } from "./stopInspection"

/**
 * Checks repository access and handles cleanup in small batches.
 */
export async function finishRepositoryRevocations(
	sweepSignal: AbortSignal,
	publicReader: Pick<RepositoryReader, "readRepositoryById"> = createGitHubRepositoryReader(),
): Promise<void> {
	// read pending cleanup deliveries in order
	const pendingDeliveries = await db
		.select({ id: deliveries.id, topicIds: sql<string[]>`${deliveries.cleanupTopicIds}[1:8]` })
		.from(deliveries)
		.where(isNotNull(deliveries.cleanupTopicIds))
		.orderBy(deliveries.receivedAt)
		.limit(16)
	// Share one GitHub read across all Inspection kinds, even if the read fails.
	const publicReadsByRepositoryId = new Map<number, Promise<RepositoryMetadata>>()
	const readRepositoryById = (githubRepositoryId: number): Promise<RepositoryMetadata> => {
		const repositoryRead =
			publicReadsByRepositoryId.get(githubRepositoryId) ?? publicReader.readRepositoryById(githubRepositoryId)
		publicReadsByRepositoryId.set(githubRepositoryId, repositoryRead)
		return repositoryRead
	}
	// bound the number of topics to process
	const cleanupJobs = pendingDeliveries
		.flatMap((delivery) => delivery.topicIds.map((topicId) => ({ deliveryId: delivery.id, topicId })))
		.slice(0, 32)
	await runWithConcurrency(cleanupJobs, 4, async ({ deliveryId, topicId }) => {
		// check cancellation before cleanup
		sweepSignal.throwIfAborted()
		try {
			await finishRepositoryRevocation(topicId, { readRepositoryById }, sweepSignal)
			// Acknowledge only this Topic. Failed work stays on the delivery for a later sweep.
			await db
				.update(deliveries)
				.set({ cleanupTopicIds: sql`nullif(array_remove(${deliveries.cleanupTopicIds},${topicId}),'{}')` })
				.where(eq(deliveries.id, deliveryId))
		} catch {
			// Rotate failed work behind other Topics and deliveries without losing its claim.
			await db
				.update(deliveries)
				.set({
					cleanupTopicIds: sql`array_append(array_remove(${deliveries.cleanupTopicIds},${topicId}),${topicId})`,
					receivedAt: new Date(),
				})
				.where(and(eq(deliveries.id, deliveryId), sql`${topicId} = any(${deliveries.cleanupTopicIds})`))
			reportError(new Error("Repository cleanup incomplete"), "inspection", { topicId })
		}
	})
}

// Pin the running inspection before pausing. Never cancel a replacement started on a new grant.
async function finishRepositoryRevocation(
	topicId: string,
	publicReader: Pick<RepositoryReader, "readRepositoryById">,
	sweepSignal: AbortSignal,
): Promise<void> {
	// Save the grant version and previous GitHub owner before the public check.
	const [revokedGrant] = await db
		.select({
			id: grants.id,
			generation: grants.generation,
			inspectionId: inspections.id,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			githubOwner: inspectionRepositories.githubOwner,
			githubName: inspectionRepositories.githubName,
			frequency: inspectionRepositories.scheduledFrequency,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
			accessChange: inspectionRepositories.accessChange,
		})
		.from(inspectionRepositories)
		.innerJoin(
			grants,
			and(
				eq(grants.ownerId, inspectionRepositories.ownerId),
				eq(grants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
				// A transfer detaches the grant before sending its idempotent notice.
				or(eq(grants.id, inspectionRepositories.githubGrantId), eq(inspectionRepositories.accessChange, "moved")),
			),
		)
		.leftJoin(
			inspections,
			and(eq(inspections.topicId, inspectionRepositories.topicId), eq(inspections.status, "running")),
		)
		.where(and(eq(inspectionRepositories.topicId, topicId), isNotNull(grants.revokedAt)))
	if (!revokedGrant) {
		return
	}
	// A prior attempt may have stopped at delivery or cancellation after recording the removal.
	if (revokedGrant.accessChange === "removed" || revokedGrant.accessChange === "moved") {
		return finishPublicAccessChange(topicId, revokedGrant, revokedGrant.accessChange === "moved")
	}

	// Skip public reads for private repositories and signed deletion or privacy events.
	const repository = await verifyPublicAccess(revokedGrant, publicReader)
	sweepSignal.throwIfAborted()
	// Compare owners only after confirming the repository is still public.
	if (repository?.visibility === "public") {
		if (repository.isArchived || revokedGrant.accessChange === "checkingArchive") {
			// Stop before the archive pause detaches the grant. A failed stop must remain retryable.
			await stopRevokedInspection(topicId, revokedGrant.inspectionId)
			await pauseInspectionRepository({ topicId, pauseReason: "archived", revokedGrant })
			return
		}
		// Keep readable results for transfers and deliberate removal.
		const hasOwnerChanged = revokedGrant.githubOwner.toLowerCase() !== repository.githubOwner.toLowerCase()
		return keepPublicRepository(topicId, revokedGrant, repository, hasOwnerChanged)
	}

	// Name the cause when known. A 404 alone can mean private or deleted.
	await pauseInspectionRepository({
		topicId,
		pauseReason: "unavailable",
		revokedGrant,
		accessLoss: repository ? "private" : toAccessLossReason(revokedGrant.accessChange),
	})

	// Cancel only the pinned run, never one started on a new connection.
	await stopRevokedInspection(topicId, revokedGrant.inspectionId)
}

async function stopRevokedInspection(topicId: string, inspectionId: string | null): Promise<void> {
	if (inspectionId) {
		await stopTopicInspection(topicId, inspectionId)
	}
}

async function verifyPublicAccess(
	revokedGrant: {
		accessChange: typeof inspectionRepositories.$inferSelect.accessChange
		repositoryVisibility: string
		githubRepositoryId: number
	},
	publicReader: Pick<RepositoryReader, "readRepositoryById">,
): Promise<RepositoryMetadata | null> {
	const shouldCheckPublicAccess =
		revokedGrant.accessChange === "checking" || revokedGrant.accessChange === "checkingArchive"
	return shouldCheckPublicAccess && revokedGrant.repositoryVisibility === "public"
		? readPublicRepository(publicReader, revokedGrant.githubRepositoryId)
		: null
}

function toAccessLossReason(
	accessChange: typeof inspectionRepositories.$inferSelect.accessChange,
): "private" | "deleted" | "lost" | "unavailable" {
	return accessChange === "deleted" || accessChange === "private" || accessChange === "lost"
		? accessChange
		: "unavailable"
}

async function readPublicRepository(
	publicReader: Pick<RepositoryReader, "readRepositoryById">,
	githubRepositoryId: number,
): Promise<RepositoryMetadata | null> {
	try {
		// Check that GitHub returned the same repository ID after any redirect.
		const repository = await publicReader.readRepositoryById(githubRepositoryId)
		if (repository.githubRepositoryId !== githubRepositoryId) {
			throw new Error("GitHub returned a different repository")
		}
		return repository
	} catch (error) {
		// Retry failures unless GitHub reported that the repository was missing.
		if (error instanceof RepositoryReadError && error.failure === "notFound") {
			return null
		}
		throw error
	}
}

async function keepPublicRepository(
	topicId: string,
	revokedGrant: { id: string; generation: number; inspectionId: string | null },
	repository: RepositoryMetadata,
	hasOwnerChanged: boolean,
): Promise<void> {
	// Save the result only if the original grant still needs this check.
	const [updatedRepository] = await db
		.update(inspectionRepositories)
		.set({
			githubOwner: repository.githubOwner,
			githubName: repository.githubName,
			defaultBranch: repository.defaultBranch,
			accessChange: hasOwnerChanged ? "moved" : "removed",
			githubGrantId: hasOwnerChanged ? null : revokedGrant.id,
			firstPushAt: null,
			latestPushAt: null,
			nextInspectionCheckAt: new Date(),
		})
		.from(grants)
		.where(
			and(
				eq(inspectionRepositories.topicId, topicId),
				eq(inspectionRepositories.githubGrantId, grants.id),
				eq(inspectionRepositories.accessChange, "checking"),
				eq(grants.id, revokedGrant.id),
				eq(grants.generation, revokedGrant.generation),
				isNotNull(grants.revokedAt),
			),
		)
		.returning({ frequency: inspectionRepositories.scheduledFrequency })
	if (updatedRepository) {
		await finishPublicAccessChange(
			topicId,
			{ ...revokedGrant, ...updatedRepository, githubOwner: repository.githubOwner, githubName: repository.githubName },
			hasOwnerChanged,
		)
	}
}

async function finishPublicAccessChange(
	topicId: string,
	repositoryChange: {
		id: string
		generation: number
		inspectionId: string | null
		githubOwner: string
		githubName: string
		frequency: typeof inspectionRepositories.$inferSelect.scheduledFrequency
	},
	hasOwnerChanged: boolean,
): Promise<void> {
	// Complete cancellation before sending a notice. A retry always uses the same delivery key.
	if (!hasOwnerChanged) {
		await stopRevokedInspection(topicId, repositoryChange.inspectionId)
	} else if (repositoryChange.frequency !== "push") {
		return
	}
	await sendInspectionRepositoryNotice({
		githubOwner: repositoryChange.githubOwner,
		githubName: repositoryChange.githubName,
		topicId,
		deliveryId: `${topicId}/${repositoryChange.id}/${repositoryChange.generation}`,
		notice: { noticeKind: hasOwnerChanged ? "moved" : "removed" },
	})
}
