// Every preview checks repository access and size. The dialog can estimate before a plan upgrade.
import { type InspectionKind, isInspectionEnabled, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { inspectionSelectionPrice } from "@carlnotes/contracts/inspectionEstimates"
import { isInspectionModelAllowed, SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import type { InspectionCreateRefusal, RepositoryModule } from "@carlnotes/contracts/inspections"
import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { db } from "@carlnotes/db"
import { customerInspectionGrant, loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { hasInspectionSkills } from "@carlnotes/db/packageSkills"
import { estimateSkillReviews } from "@carlnotes/pipeline/inspections/estimateSkillReviews"
import { canUseInspectionFileNotes } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { skillMetadataPaths } from "@carlnotes/pipeline/inspections/inspectionSkillMetadata"
import {
	checkInspectionStart,
	type InspectionStartRefused,
} from "@carlnotes/pipeline/inspections/inspectionStartChecks"
import { measureRepository, toStoredModulePaths } from "@carlnotes/pipeline/inspections/measureRepository"
import { readArchiveInChildProcess } from "@carlnotes/pipeline/inspections/prepareInspectionSnapshot"
import type { RepositoryMetadata, RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { isAllowed, topicsRemaining } from "../authorization"
import {
	inspectionReader,
	isGitHubRepositoryUrl,
	loadRepositoryRefusal,
	readSelectedRepository,
} from "./inspectionRepositoryChecks"

// why a preview or a create is refused: a create refusal, or an admin's pause, which the api reports as paused
export type InspectionCreateRefusalKind = InspectionCreateRefusal | "switchedOff"

// a refused preview or create, with the cents short if the start gate refused it, and, for a repository over the
// limit with no module picked, its modules and measured size
export type InspectionCreateRefused = {
	status: "refused"
	refusal: InspectionCreateRefusalKind
	shortCents?: number
	isUsingCustomerModel?: boolean
	// the modules to pick from, the workspaces an upgrade cannot change, and the measured size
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
	// the inspection kind, the model asked for, the picked module paths, and an optional reader
	inspectionKind: InspectionKind
	inspectionModel?: ReleasedInspectionModel
	modulePaths?: string[]
	reader?: RepositoryReader
}

// a request that every refusal passed: the repository, the stored module paths, the measured size, and the estimate
export type CheckedInspectionTopic = {
	status: "checked"
	canUseSharedReads: boolean
	inspectionModel: ReleasedInspectionModel
	inspectionPayer: InspectionPayer
	// the repository at its default branch's commit and the grant that reads it
	commitSha: string
	githubGrantId?: string
	repository: RepositoryMetadata
	// what is picked, its measured size, the estimate, and an own key's model id
	modules: RepositoryModule[]
	modulePaths: string[] | null
	inspectableBytes: number
	inspectableFileCount?: number
	omittedFileCount?: number
	estimateCents: number
	customerModelId?: string
}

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

	// the plan and the model, which Security never substitutes
	const checkInspectionPlanResult = await checkInspectionPlan(request, action)
	if (checkInspectionPlanResult.status === "refused") {
		return checkInspectionPlanResult
	}
	const { canCreate, inspectionPayer, inspectionModel, customerModelId } = checkInspectionPlanResult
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

	// only a request that can create checks the repository limit and a duplicate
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

	// the estimate, and the start check against the budget
	const canUseSharedReads = await canUseInspectionFileNotes(inspectionKind, "anthropicStandard", inspectionPayer)
	const { estimateCents: baseCents } = inspectionSelectionPrice({
		canUseSharedReads,
		inspectableFileCount: measured.inspectableFileCount,
		inspectionKind,
		inspectableBytes: measured.inspectableBytes,
		inspectionModel,
		defaultInspectionModel: defaultInspectionModel(),
	})
	// Price the authorized selection before confirmation without saving a new Topic or naming a package remotely.
	const { reviewPaths, ...selection } = measured
	const estimateCents = await firstEstimate(baseCents, measured, {
		canUseSharedReads,
		userId,
		reader,
		repository,
		inspectionKind,
		inspectionModel,
		inspectionPayer,
	})
	const startRefusal =
		canCreate &&
		(await checkInspectionStart({
			topicOwnerId: userId,
			billedUserId: userId,
			inspectionPayer,
			trigger: "creation",
			isPreview: action === "dialog",
			inspectionKind,
			estimateCents,
			isRepositoryPaused: false,
		}))
	if (startRefusal) {
		return toCreateRefusal(startRefusal, inspectionPayer)
	}
	return {
		...selection,
		canUseSharedReads,
		status: "checked",
		githubGrantId,
		repository,
		estimateCents,
		inspectionModel,
		inspectionPayer,
		customerModelId,
	}
}

/**
 * Returns whether the user's plan allows a create, who pays, and the model, or the plan's or the model's refusal. The
 * dialog estimates before a plan upgrade, except for Security, which needs a plan with paid inspections.
 */
async function checkInspectionPlan(
	inspectionTopicRequest: InspectionTopicRequest,
	inspectionTopicAction: "dialog" | "tool" | "create",
): Promise<
	| {
			// an allowed plan, whether it can create, who pays, and the model
			status: "allowed"
			canCreate: boolean
			inspectionPayer: InspectionPayer
			inspectionModel: ReleasedInspectionModel
			customerModelId?: string
	  }
	| InspectionCreateRefused
> {
	// the plan, which the dialog may estimate without
	const canCreate = await isAllowed(inspectionTopicRequest.userId, "inspection:create")
	if (!canCreate && (inspectionTopicAction !== "dialog" || inspectionTopicRequest.inspectionKind === "security")) {
		return { status: "refused", refusal: "planWithoutInspections" }
	}

	// the payer and the model
	const inspectionPayer = await loadInspectionPayer(inspectionTopicRequest.userId)
	const loadInspectionModelResult = await loadInspectionModel(
		inspectionTopicRequest.userId,
		inspectionPayer,
		inspectionTopicRequest,
	)
	return loadInspectionModelResult.status === "refused"
		? loadInspectionModelResult
		: { ...loadInspectionModelResult, canCreate, inspectionPayer }
}

/**
 * Returns the model an inspection runs on. Another kind takes the platform model the request names, or the default
 * model on an own key. Security runs Claude Opus on the platform or the account's allowed Opus model on an own key,
 * and refuses a request that names another platform model, or an own-key account with no allowed Opus model.
 */
async function loadInspectionModel(
	userId: string,
	inspectionPayer: InspectionPayer,
	{ inspectionKind, inspectionModel: requestedInspectionModel }: InspectionTopicRequest,
): Promise<
	{ status: "allowed"; inspectionModel: ReleasedInspectionModel; customerModelId?: string } | InspectionCreateRefused
> {
	// another kind's model, which a customer's connected model takes precedence over
	if (inspectionKind !== "security") {
		return { status: "allowed", inspectionModel: toPlatformInspectionModel(inspectionPayer, requestedInspectionModel) }
	}

	// the platform runs Claude Opus, and refuses a request for any other model
	const securityModelRefusal: InspectionCreateRefused = { status: "refused", refusal: "securityModelUnavailable" }
	if (!isInspectionModelAllowed("security", requestedInspectionModel ?? SECURITY_INSPECTION_MODEL)) {
		return securityModelRefusal
	}
	if (inspectionPayer === "platform") {
		return { status: "allowed", inspectionModel: SECURITY_INSPECTION_MODEL }
	}

	// a customer model key runs the account's allowed Opus model
	const securityInspectionGrant = await customerInspectionGrant(userId, db, "security")
	return securityInspectionGrant
		? {
				status: "allowed",
				inspectionModel: SECURITY_INSPECTION_MODEL,
				customerModelId: securityInspectionGrant.modelId,
			}
		: { ...securityModelRefusal, isUsingCustomerModel: true }
}

// A customer’s connected model takes precedence over any platform selection, and a request that names no model runs
// the environment's default
function toPlatformInspectionModel(
	inspectionPayer: InspectionPayer,
	requestedInspectionModel?: ReleasedInspectionModel,
): ReleasedInspectionModel {
	return inspectionPayer === "customer"
		? defaultInspectionModel()
		: (requestedInspectionModel ?? defaultInspectionModel())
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
	reviewPaths: string[]
	commitSha: string
	modules: RepositoryModule[]
	modulePaths: string[] | null
	inspectableBytes: number
	inspectableFileCount?: number
	omittedFileCount?: number
}

/**
 * Measures the selected whole files at the default branch commit and rejects unknown workspaces.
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
	let reviewPaths: string[] = []
	const {
		modules,
		inspectableBytes,
		inspectableFileCount,
		omittedPaths,
		unknownModulePaths,
		supportsPackageChanges,
		unsupportedWorkspaces,
	} = await measureRepository({
		onSelection: (tree, paths) => {
			reviewPaths = [...paths, ...skillMetadataPaths(tree, paths)]
		},
		inspectionKind,
		reader,
		repository,
		commitSha,
		modulePaths,
	})

	// the archive's size, a path that is no module, and the measured size against the limit
	if (unknownModulePaths.length > 0) {
		return { status: "refused", refusal: "unknownModulePath" }
	}

	// Mixed repositories can continue by picking a supported workspace.
	if (inspectionKind === "upgrades" && (!supportsPackageChanges || unsupportedWorkspaces?.length)) {
		const picker = modulePaths || supportsPackageChanges ? { modules, inspectableBytes, unsupportedWorkspaces } : {}
		return { status: "refused", refusal: "unsupportedStack", ...picker }
	}

	return {
		status: "measured",
		reviewPaths,
		commitSha,
		modules,
		modulePaths,
		inspectableBytes,
		inspectableFileCount,
		...(omittedPaths?.length ? { omittedFileCount: omittedPaths.length } : {}),
	}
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

async function firstEstimate(
	baseCents: number,
	selection: PickedModules,
	{
		userId,
		reader,
		repository,
		inspectionKind,
		inspectionModel,
		inspectionPayer,
		canUseSharedReads,
	}: Pick<CheckedInspectionTopic, "repository" | "inspectionModel" | "inspectionPayer" | "canUseSharedReads"> &
		Pick<InspectionTopicRequest, "inspectionKind" | "userId"> & { reader: RepositoryReader },
): Promise<number> {
	const { reviewPaths } = selection
	let estimateCents = baseCents
	try {
		if (reviewPaths.length && (await hasInspectionSkills())) {
			const archive = await reader.readArchive(repository, selection.commitSha)
			const files = await readArchiveInChildProcess(archive, reviewPaths)
			// Use the judgment rate for this payer.
			const plan = {
				billingOwnerId: userId,
				inspectionPayer,
				canUseFileNotes: inspectionModel === "anthropicStandard" && canUseSharedReads,
			}
			const skillReviewEstimate = await estimateSkillReviews(inspectionKind, { identity: "new" }, files, plan)
			estimateCents += skillReviewEstimate?.full ?? 0
		}
	} catch (error) {
		reportErrorName(error, "inspection", { step: "estimateSkillReviews" })
	}

	return estimateCents
}
