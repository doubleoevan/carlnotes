// who can see an offered repository on GitHub: everybody, or the recipient with their own access.
// a public repository can turn private after the offer, so the page, the emails and the takeover ask GitHub again

import { MINUTE_MS } from "@carlnotes/contracts/time"
import type { TransferRepositoryAccess } from "@carlnotes/contracts/topicTransfers"
import { db } from "@carlnotes/db"
import { cacheJson, saveRedisJson } from "@carlnotes/db/redis"
import { githubRepositoryGrants } from "@carlnotes/db/schema/inspectionRepositories"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { createInstalledReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, isNull } from "drizzle-orm"
import type { TransferOffer } from "./transferOfferRows"

// how long the visibility that GitHub last reported counts, and how long a failed request delays the next request
const REPOSITORY_VISIBILITY_TTL_MS = 10 * MINUTE_MS
const UNAVAILABLE_REPOSITORY_TTL_MS = MINUTE_MS / 2

// whether everybody can see the repository, or unavailable if GitHub failed
export type OfferedRepositoryVisibility = "public" | "private" | "unavailable"

/**
 * Returns whether GitHub shows a repository to everybody, as of at most ten minutes ago.
 * A repository that is stored as private stays private without a request.
 */
export async function readOfferedRepositoryVisibility({
	githubRepositoryId,
	repositoryVisibility,
}: TransferOffer["offeredRepository"]): Promise<OfferedRepositoryVisibility> {
	if (repositoryVisibility !== "public") {
		return "private"
	}
	return cacheJson<OfferedRepositoryVisibility>({
		key: toVisibilityCacheKey(githubRepositoryId),
		ttlMs: toVisibilityTtlMs,
		load: () => readGitHubVisibility(githubRepositoryId),
	})
}

/**
 * Returns whether GitHub shows a repository to everybody now, and stores the result for the page and the emails.
 */
export async function refreshOfferedRepositoryVisibility({
	githubRepositoryId,
	repositoryVisibility,
}: TransferOffer["offeredRepository"]): Promise<OfferedRepositoryVisibility> {
	if (repositoryVisibility !== "public") {
		return "private"
	}
	const githubVisibility = await readGitHubVisibility(githubRepositoryId)
	await saveRedisJson({
		key: toVisibilityCacheKey(githubRepositoryId),
		value: githubVisibility,
		ttlMs: toVisibilityTtlMs(githubVisibility),
	})
	return githubVisibility
}

// where the visibility that GitHub last reported is stored, and for how long
function toVisibilityCacheKey(githubRepositoryId: number): string {
	return `offered-repository-visibility:${githubRepositoryId}`
}
function toVisibilityTtlMs(githubVisibility: OfferedRepositoryVisibility): number {
	return githubVisibility === "unavailable" ? UNAVAILABLE_REPOSITORY_TTL_MS : REPOSITORY_VISIBILITY_TTL_MS
}

// whether the recipient can see the repository, with the GitHub grant that the recipient's own reads use from now on.
// the grant is null for a public repository that the recipient hasn't connected
export type RecipientRepositoryAccess =
	| {
			repositoryAccess: Extract<TransferRepositoryAccess, "visible">
			repositoryVisibility: string
			githubGrantId: string | null
	  }
	| { repositoryAccess: Exclude<TransferRepositoryAccess, "visible"> }

// the recipient, the repository, and the repository's visibility if the caller has just asked GitHub
type ReadRecipientRepositoryAccessOptions = {
	recipientUserId: string
	offeredRepository: TransferOffer["offeredRepository"]
	currentGitHubVisibility?: OfferedRepositoryVisibility
}

/**
 * Returns whether the recipient can see an offered repository.
 * A private repository needs a read with the recipient's own GitHub App access, never with the sender's.
 */
export async function readRecipientRepositoryAccess({
	recipientUserId,
	offeredRepository,
	currentGitHubVisibility,
}: ReadRecipientRepositoryAccessOptions): Promise<RecipientRepositoryAccess> {
	// read who can see the repository. a public repository needs no further proof
	const githubVisibility = currentGitHubVisibility ?? (await readOfferedRepositoryVisibility(offeredRepository))
	if (githubVisibility === "unavailable") {
		return { repositoryAccess: "unavailable" }
	}
	const githubGrantId = await loadGitHubGrantId(recipientUserId, offeredRepository.githubRepositoryId)
	if (githubVisibility === "public") {
		return { repositoryAccess: "visible", repositoryVisibility: "public", githubGrantId }
	}

	// prove access to a private repository with a live read
	if (!githubGrantId) {
		return { repositoryAccess: "private" }
	}
	try {
		const repositoryReader = await createInstalledReader(recipientUserId, githubGrantId)
		await repositoryReader.readRepositoryById(offeredRepository.githubRepositoryId)
	} catch (error) {
		// the read ends an access that GitHub no longer accepts
		if (!(await loadGitHubGrantId(recipientUserId, offeredRepository.githubRepositoryId))) {
			return { repositoryAccess: "private" }
		}

		// only a missing repository proves that the recipient has no access
		reportErrorName(error, "inspection", { step: "readOfferedRepository" })
		return { repositoryAccess: "unavailable" }
	}

	// a repository that is stored as public has turned private since the offer
	const { repositoryVisibility: storedVisibility } = offeredRepository
	return {
		repositoryAccess: "visible",
		repositoryVisibility: storedVisibility === "public" ? "private" : storedVisibility,
		githubGrantId,
	}
}

/**
 * Returns whether a list may name an offered repository to the recipient, as of at most ten minutes ago.
 */
export async function canNameRepositoryToRecipient({
	recipientUserId,
	offeredRepository,
}: Omit<ReadRecipientRepositoryAccessOptions, "currentVisibility">): Promise<boolean> {
	const repositoryAccess = await cacheJson<TransferRepositoryAccess>({
		key: `offered-repository-access:${recipientUserId}:${offeredRepository.githubRepositoryId}`,
		ttlMs: (loadedAccess) =>
			loadedAccess === "visible" ? REPOSITORY_VISIBILITY_TTL_MS : UNAVAILABLE_REPOSITORY_TTL_MS,
		load: async () => (await readRecipientRepositoryAccess({ recipientUserId, offeredRepository })).repositoryAccess,
	})
	return repositoryAccess === "visible"
}

// the id of the recipient's own GitHub grant for a repository, or null if the recipient has none
async function loadGitHubGrantId(userId: string, githubRepositoryId: number): Promise<string | null> {
	const [activeGitHubGrant] = await db
		.select({ id: githubRepositoryGrants.id })
		.from(githubRepositoryGrants)
		.where(
			and(
				eq(githubRepositoryGrants.ownerId, userId),
				eq(githubRepositoryGrants.githubRepositoryId, githubRepositoryId),
				isNull(githubRepositoryGrants.revokedAt),
				isNotNull(githubRepositoryGrants.githubUserId),
			),
		)
	return activeGitHubGrant?.id ?? null
}

// read the repository the way a visitor can, without anybody's GitHub App access
async function readGitHubVisibility(githubRepositoryId: number): Promise<OfferedRepositoryVisibility> {
	try {
		const { visibility } = await createGitHubRepositoryReader().readRepositoryById(githubRepositoryId)
		return visibility === "public" ? "public" : "private"
	} catch (error) {
		// GitHub says that a repository is missing if the reader may not see it
		if (error instanceof RepositoryReadError && error.failure === "notFound") {
			return "private"
		}
		reportErrorName(error, "inspection", { step: "readOfferedRepository" })
		return "unavailable"
	}
}
