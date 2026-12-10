// Every preview checks repository access and size. The dialog can estimate before a plan upgrade.
import {
	DEFAULT_INSPECTION_MODEL,
	type InspectionKind,
	type InspectionModel,
	isInspectionEnabled,
} from "@carlnotes/contracts/enums"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_TREE_LIMIT_BYTES,
	type InspectionCreateRefusal,
	type RepositoryModule,
	toDefaultInspectionEstimateCents,
} from "@carlnotes/contracts/inspections"
import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { type DbHandle, db } from "@carlnotes/db"
import { loadInspectionPayer } from "@carlnotes/db/inspectionExecution"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import {
	createGitHubRepositoryReader,
	parseGitHubRepositoryUrl,
} from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { createInstalledReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { measureRepository, toStoredModulePaths } from "@carlnotes/pipeline/inspections/measureRepository"
import {
	type RepositoryMetadata,
	RepositoryReadError,
	type RepositoryReader,
} from "@carlnotes/pipeline/inspections/repositoryReader"
import { checkInspectionStart, type InspectionStartRefused } from "@carlnotes/pipeline/inspections/startInspection"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { and, eq } from "drizzle-orm"
import { isAllowed, isOverRepositoryLimit, topicsRemaining } from "../authorization"

// why a preview or a create is refused: a create refusal, or an admin's pause, which the api reports as paused
export type InspectionCreateRefusalKind = InspectionCreateRefusal | "switchedOff"

// a refused preview or create, with the cents short if the start gate refused it, and, for a repository over the
// limit with no module picked, its modules and measured size
export type InspectionCreateRefused = {
	status: "refused"
	refusal: InspectionCreateRefusalKind
	shortCents?: number
	isUsingCustomerModel?: boolean
	modules?: RepositoryModule[]
	unsupportedWorkspaces?: string[]
	inspectableBytes?: number
}

// a GitHub read that failed for a reason other than the repository, which the api reports as unavailable
export type InspectionCreateUnavailable = { status: "unavailable" }

// a preview's or a create's request, and the reader that reads the repository
export type InspectionTopicRequest = {
	userId: string
	repositoryUrl: string
	githubGrantId?: string
	inspectionKind: InspectionKind
	inspectionModel?: InspectionModel
	modulePaths?: string[]
	reader?: RepositoryReader
}

// a request that every refusal passed: the repository, the stored module paths, the measured size, and the estimate
export type CheckedInspectionTopic = {
	status: "checked"
	inspectionModel: InspectionModel
	inspectionPayer: InspectionPayer
	commitSha: string
	githubGrantId?: string
	repository: RepositoryMetadata
	modules: RepositoryModule[]
	modulePaths: string[] | null
	inspectableBytes: number
	estimateCents: number
}

// a refusal, the repository's metadata, or a read that failed for another reason
type RepositoryReadResult = InspectionCreateRefused | InspectionCreateUnavailable | RepositoryMetadata

/**
 * Returns the first refusal of an inspection Topic's request, or the checked request: the plan, the url, the topic
 * limit, the repository, the repository limit, a duplicate, the measured size, and the first Inspection's start.
 */
export async function checkInspectionTopic(
	request: InspectionTopicRequest,
	action: "dialog" | "tool" | "create",
): Promise<CheckedInspectionTopic | InspectionCreateRefused | InspectionCreateUnavailable> {
	// Every signed-in owner may estimate an authorized repository. Creation still requires access.
	const { userId, repositoryUrl, inspectionKind, githubGrantId } = request
	if (!isInspectionEnabled(inspectionKind)) {
		return { status: "refused", refusal: "switchedOff" }
	}
	const canCreate = await isAllowed(userId, "inspection:create")
	if (!canCreate && action !== "dialog") {
		return { status: "refused", refusal: "planWithoutInspections" }
	}
	if (!githubGrantId && !isGitHubRepositoryUrl(repositoryUrl)) {
		return { status: "refused", refusal: "notGitHubRepositoryUrl" }
	}

	// the topic limit, which counts every Topic the user owns
	if (canCreate && (await topicsRemaining(userId)) <= 0) {
		return { status: "refused", refusal: "overTopicLimit" }
	}

	// the repository, then the repository limit and a duplicate, which its id decides
	const reader = await inspectionReader(request)
	if (!reader) {
		return { status: "refused", refusal: "notFound" }
	}
	const repository = await readSelectedRepository(reader, repositoryUrl)
	if ("status" in repository) {
		return repository
	}
	const limitRefusal = canCreate ? await loadRepositoryRefusal({ userId, repository, inspectionKind }) : null
	if (limitRefusal) {
		return limitRefusal
	}

	// the measured size of what is picked, then the first Inspection's start refusals against its estimate
	let measured: PickedModules | InspectionCreateRefused
	try {
		measured = await measurePickedModules({ reader, inspectionKind, repository, modulePaths: request.modulePaths })
	} catch (error) {
		// A branch or manifest read can fail after metadata succeeded.
		reportErrorName(error, "inspection", { step: "measureRepository" })
		return { status: "unavailable" }
	}
	if (measured.status !== "measured") {
		return measured
	}

	// Use one payer lookup for both the estimate and the budget check.
	const inspectionPayer = await loadInspectionPayer(userId)
	const inspectionModel = toPlatformInspectionModel(inspectionPayer, request.inspectionModel)
	const estimateCents = toDefaultInspectionEstimateCents(inspectionKind, measured.inspectableBytes, inspectionModel)
	const startRefusal =
		canCreate &&
		(await checkInspectionStart({
			ownerId: userId,
			inspectionPayer,
			trigger: "creation",
			inspectionKind,
			estimateCents,
			isRepositoryPaused: false,
		}))
	if (startRefusal) {
		return toCreateRefusal(startRefusal, inspectionPayer)
	}
	return { ...measured, status: "checked", githubGrantId, repository, estimateCents, inspectionModel, inspectionPayer }
}

// A customer’s connected model takes precedence over any platform selection.
function toPlatformInspectionModel(
	inspectionPayer: InspectionPayer,
	requestedInspectionModel = DEFAULT_INSPECTION_MODEL,
): InspectionModel {
	return inspectionPayer === "customer" ? DEFAULT_INSPECTION_MODEL : requestedInspectionModel
}

// A failed installation lookup must never fall back to an unauthenticated read.
async function inspectionReader({
	githubGrantId,
	userId,
	reader,
}: InspectionTopicRequest): Promise<RepositoryReader | null> {
	if (!githubGrantId) {
		return reader ?? createGitHubRepositoryReader()
	}
	return createInstalledReader(userId, githubGrantId).catch(() => null)
}

// whether a url names one repository on github.com, which asks no request
function isGitHubRepositoryUrl(repositoryUrl: string): boolean {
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
async function readSelectedRepository(reader: RepositoryReader, repositoryUrl: string): Promise<RepositoryReadResult> {
	// the read, where a failure about the repository is a refusal
	let repository: RepositoryMetadata
	try {
		repository = reader.installedRepositoryId
			? await reader.readRepositoryById(reader.installedRepositoryId)
			: await reader.readRepository(repositoryUrl)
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

	// an archived repository and one that is not public
	if (repository.isArchived) {
		return { status: "refused", refusal: "archived" }
	}
	if (
		reader.installedRepositoryId
			? reader.installedRepositoryId !== repository.githubRepositoryId
			: repository.visibility !== "public"
	) {
		return { status: "refused", refusal: "notPublic" }
	}
	return repository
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
	repository,
	inspectionKind,
	handle = db,
}: RepositoryRefusalOptions): Promise<InspectionCreateRefused | null> {
	// the repository limit, which an admin is never over
	const { githubRepositoryId } = repository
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

// the repository at its default branch, the reader, and the module paths the request picks
type MeasurePickedModulesOptions = {
	inspectionKind: InspectionKind
	reader: RepositoryReader
	repository: RepositoryMetadata
	modulePaths: string[] | undefined
}

// what is picked and its measured size, with every repository module and its size
type PickedModules = {
	status: "measured"
	commitSha: string
	modules: RepositoryModule[]
	modulePaths: string[] | null
	inspectableBytes: number
}

/**
 * Measures what a request picks at the default branch's commit, refusing a tree over 1 GB, a path that is no detected
 * module, and a measured size over the limit, which for no pick includes the modules so the dialog opens the picker.
 */
async function measurePickedModules({
	reader,
	repository,
	modulePaths: requestedModulePaths,
	inspectionKind,
}: MeasurePickedModulesOptions): Promise<PickedModules | InspectionCreateRefused> {
	// the measure at the default branch's commit
	const modulePaths = toStoredModulePaths(requestedModulePaths)
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const { modules, inspectableBytes, treeBytes, unknownModulePaths, supportsPackageChanges, unsupportedWorkspaces } =
		await measureRepository({
			inspectionKind,
			reader,
			repository,
			commitSha,
			modulePaths,
		})

	// the archive's size, a path that is no module, and the measured size against the limit
	if (treeBytes > INSPECTION_TREE_LIMIT_BYTES) {
		return { status: "refused", refusal: "overTreeLimit" }
	}
	if (unknownModulePaths.length > 0) {
		return { status: "refused", refusal: "unknownModulePath" }
	}

	// Mixed repositories can continue by picking a supported workspace.
	if (inspectionKind === "upgrades" && (!supportsPackageChanges || unsupportedWorkspaces?.length)) {
		const picker = modulePaths || supportsPackageChanges ? { modules, inspectableBytes, unsupportedWorkspaces } : {}
		return { status: "refused", refusal: "unsupportedStack", ...picker }
	}

	// a measured size over the limit
	if (inspectableBytes > INSPECTION_SIZE_LIMIT_BYTES) {
		const pickerFields = modulePaths === null ? { modules, inspectableBytes } : {}
		return { status: "refused", refusal: "overSizeLimit", ...pickerFields }
	}
	return { status: "measured", commitSha, modules, modulePaths, inspectableBytes }
}

/**
 * Maps a creation or conversion start to its refusal. Neither checks for a changed commit or a paused repository.
 */
function toCreateRefusal(
	{ refusal, shortCents }: InspectionStartRefused,
	inspectionPayer: InspectionPayer,
): InspectionCreateRefused {
	// a refusal a creation's start never asks
	if (refusal === "unchanged" || refusal === "repositoryPaused") {
		throw new Error(`the first Inspection's start was refused as ${refusal}`)
	}
	return {
		status: "refused",
		refusal,
		...(shortCents ? { shortCents } : {}),
		...(inspectionPayer === "customer" ? { isUsingCustomerModel: true } : {}),
	}
}
