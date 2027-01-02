// the repository that a preview of a Topic's next read looks at, and who may ask for a full read or another AI model
import type { ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { isInspectionModelAllowed } from "@carlnotes/contracts/inspectionProviders"
import type { InspectionSelection } from "@carlnotes/contracts/inspectionRepositories"
import type { InspectionReadPreviewInput, NextInspectionOwner } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { canStartFullInspection, loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { authorizedRepositoryColumns, isInspectionBlocked } from "@carlnotes/db/inspectionMetadata"
import { memoizeInRequest } from "@carlnotes/db/requestMemo"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { eq } from "drizzle-orm"
import { createNextOwnerReader, inspectionRepositoryReader } from "./installedRepositoryReader"
import { toStoredModulePaths } from "./measureRepository"
import type { RepositoryMetadata, RepositoryReader } from "./repositoryReader"

/**
 * Describes the repository of a Topic that can be inspected, at the commit of its default branch, with the repository
 * row's fields that an estimate reads.
 */
export type PreviewRepository = Pick<
	typeof inspectionRepositories.$inferSelect,
	"inspectableBytes" | "topicId" | "inspectionKind" | "inspectionModel" | "modulePaths" | "ownerId"
> & {
	repositoryRevision?: number
	isDraft?: boolean
	// the owner whose billing choice sets the payer: the next owner of an offered Topic, or else the Topic's owner
	billingOwnerId: string
	nextOwner?: NextInspectionOwner
	reader: RepositoryReader
	repository: RepositoryMetadata
	commitSha: string
	baseline: string | null
}

/**
 * Loads the Topic's repository row, the reader, GitHub's metadata of the repository and its default branch's commit.
 * Returns null if the Topic cannot be inspected, or the user may not ask for a full read or for the model.
 */
export async function loadPreviewRepository({
	topicId,
	userId,
	ownerFull,
	chosenInspectionModel,
	draft,
	nextOwner,
}: Pick<InspectionReadPreviewInput, "topicId" | "userId" | "ownerFull" | "chosenInspectionModel" | "nextOwner"> & {
	draft?: InspectionSelection
}): Promise<PreviewRepository | null> {
	// read the authorized repository
	const [row] = await db
		.select(authorizedRepositoryColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	// reject missing or paused repositories, and a draft of anyone but the owner
	if (!row || isPreviewBlocked(row, nextOwner) || (draft && row.ownerId !== userId)) {
		return null
	}
	const { inspectionKind, inspectionModel, githubRepositoryId, modulePaths, ownerId, inspectedCommitSha } = row
	// Recheck the full read and the model before opening GitHub.
	const requestedInspectionModel = draft?.inspectionModel ?? chosenInspectionModel
	if (!(await canRequestRead({ row, userId, ownerFull, requestedInspectionModel }))) {
		return null
	}
	// read the current repository metadata once for each request, because a next owner's request estimates every
	// Inspection of the repository
	const reader = nextOwner ? await createNextOwnerReader(row, nextOwner) : await inspectionRepositoryReader(topicId)
	const repositoryKey = JSON.stringify([nextOwner ?? topicId, githubRepositoryId, row.repositoryVisibility])
	const repository = await memoizeInRequest(`preview-repository:${repositoryKey}`, () =>
		reader.readRepositoryById(githubRepositoryId),
	)
	// check archive status and repository identity
	if (
		repository.isArchived ||
		repository.githubRepositoryId !== githubRepositoryId ||
		(repository.visibility !== "public" && reader.installedRepositoryId !== githubRepositoryId)
	) {
		return null
	}

	// resolve the commit of the default branch
	const commitSha = await memoizeInRequest(`preview-commit:${repositoryKey}`, () =>
		reader.readDefaultBranchCommit(repository),
	)
	const repositoryRowFields = {
		inspectableBytes: row.inspectableBytes,
		inspectionKind,
		inspectionModel: requestedInspectionModel ?? inspectionModel,
		modulePaths: draft ? toStoredModulePaths(draft.modulePaths) : modulePaths,
		repositoryRevision: row.updatedAt?.getTime(),
		isDraft: !!draft,
		ownerId,
		billingOwnerId: nextOwner?.userId ?? ownerId,
		nextOwner,
		baseline: inspectedCommitSha,
	}
	return { topicId, reader, repository, commitSha, ...repositoryRowFields }
}

// checks whether a person may ask for a full read and for an AI model in place of the saved one. nobody chooses a model
// for the Topic owner's own key
async function canRequestRead({
	row: { ownerId, inspectionKind },
	userId,
	ownerFull,
	requestedInspectionModel,
}: Pick<InspectionReadPreviewInput, "userId" | "ownerFull"> & {
	row: Pick<PreviewRepository, "ownerId" | "inspectionKind">
	requestedInspectionModel?: ReleasedInspectionModel
}): Promise<boolean> {
	// anybody who may start an Inspection may ask for the next read on the saved model
	if (!ownerFull && !requestedInspectionModel) {
		return true
	}

	// refuse a full read on an own key to everybody but its owner
	const inspectionPayer = await loadInspectionPayer(ownerId)
	if (ownerFull && !canStartFullInspection({ userId, topicOwnerId: ownerId, inspectionPayer })) {
		return false
	}

	// another model than the saved one needs the platform's models and has to fit the kind
	return (
		!requestedInspectionModel ||
		(inspectionPayer === "platform" && isInspectionModelAllowed(inspectionKind, requestedInspectionModel))
	)
}

// check whether no read can start. the present owner's lost access doesn't stop a next owner's read
function isPreviewBlocked(
	repositoryRow: Pick<typeof inspectionRepositories.$inferSelect, "pausedAt" | "pauseReason" | "accessChange">,
	nextOwner: NextInspectionOwner | undefined,
): boolean {
	return nextOwner
		? repositoryRow.pausedAt !== null && repositoryRow.pauseReason !== "unavailable"
		: isInspectionBlocked(repositoryRow)
}
