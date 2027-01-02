// The create check's repository reads: the reader a request uses, the repository read with its refusals, and the
// refusals of a repository over the user's limit or one they already inspect under the kind
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type DbHandle, db } from "@carlnotes/db"
import { isOverRepositoryLimit } from "@carlnotes/db/inspectionPlan"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { parseGitHubRepositoryUrl } from "@carlnotes/pipeline/inspections/githubRepositoryUrl"
import { createInstalledReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import {
	type RepositoryMetadata,
	RepositoryReadError,
	type RepositoryReader,
} from "@carlnotes/pipeline/inspections/repositoryReader"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { and, eq } from "drizzle-orm"
import type {
	InspectionCreateRefused,
	InspectionCreateUnavailable,
	InspectionTopicRequest,
} from "./checkInspectionTopic"

// a refusal, the repository's metadata, or a read that failed for another reason
type RepositoryReadResult = InspectionCreateRefused | InspectionCreateUnavailable | RepositoryMetadata

// A failed installation lookup must never fall back to an unauthenticated read.
export async function inspectionReader({
	githubGrantId,
	userId,
	reader: repositoryReader,
}: InspectionTopicRequest): Promise<RepositoryReader | null> {
	if (!githubGrantId) {
		return repositoryReader ?? createGitHubRepositoryReader()
	}
	return createInstalledReader(userId, githubGrantId).catch(() => null)
}

// whether a url names one repository on github.com, which asks no request
export function isGitHubRepositoryUrl(repositoryUrl: string): boolean {
	try {
		parseGitHubRepositoryUrl(repositoryUrl)
		return true
	} catch {
		return false
	}
}

/**
 * Reads a repository by its url, refusing one that is not found, which a private one reads as, one that is archived,
 * and one whose visibility is not public. A read that fails for another reason is reported and is unavailable.
 */
export async function readSelectedRepository(
	repositoryReader: RepositoryReader,
	repositoryUrl: string,
): Promise<RepositoryReadResult> {
	// the read, where a failure about the repository is a refusal
	let repositoryMetadata: RepositoryMetadata
	try {
		repositoryMetadata = repositoryReader.installedRepositoryId
			? await repositoryReader.readRepositoryById(repositoryReader.installedRepositoryId)
			: await repositoryReader.readRepository(repositoryUrl)
	} catch (error) {
		// a repository that is not found, or a url that names none
		const isRepositoryFailure =
			error instanceof RepositoryReadError &&
			(error.failure === "notFound" || error.failure === "notGitHubRepositoryUrl")
		if (isRepositoryFailure) {
			return { status: "refused", refusal: error.failure }
		}

		// any other failure is reported
		reportErrorName(error, "inspection", { step: "readRepository" })
		return { status: "unavailable" }
	}

	// an archived repository
	if (repositoryMetadata.isArchived) {
		return { status: "refused", refusal: "archived" }
	}

	// an installed reader reads only its own repository, and any other reader only a public one
	if (
		repositoryReader.installedRepositoryId
			? repositoryReader.installedRepositoryId !== repositoryMetadata.githubRepositoryId
			: repositoryMetadata.visibility !== "public"
	) {
		return { status: "refused", refusal: "notPublic" }
	}

	// a repository that passed every check
	return repositoryMetadata
}

// the user, the repository they ask for, its inspection kind, and the handle that reads under the create's lock
type RepositoryRefusalOptions = {
	userId: string
	repository: Pick<RepositoryMetadata, "githubRepositoryId">
	inspectionKind: InspectionKind
	handle?: DbHandle
}

/**
 * Returns the refusal of a repository over the user's repository limit, or of one they already inspect under this
 * inspection kind, or null.
 */
export async function loadRepositoryRefusal({
	userId,
	repository: repositoryMetadata,
	inspectionKind,
	handle = db,
}: RepositoryRefusalOptions): Promise<InspectionCreateRefused | null> {
	// the repository limit, which an admin is never over
	const { githubRepositoryId } = repositoryMetadata
	if (await isOverRepositoryLimit(userId, githubRepositoryId, handle)) {
		return { status: "refused", refusal: "overRepositoryLimit" }
	}

	// an inspection Topic the user already owns for this repository and inspection kind
	const [duplicateRow] = await handle
		.select({ topicId: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(
			and(
				eq(inspectionRepositories.ownerId, userId),
				eq(inspectionRepositories.githubRepositoryId, githubRepositoryId),
				eq(inspectionRepositories.inspectionKind, inspectionKind),
			),
		)
	return duplicateRow ? { status: "refused", refusal: "duplicate" } : null
}
