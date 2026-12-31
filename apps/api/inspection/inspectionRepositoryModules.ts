// measure the selected files and clear a historical size pause on a valid save

import type { InspectionKind, ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { isInspectionModelAllowed } from "@carlnotes/contracts/inspectionProviders"
import type {
	InspectionRepositoryModulePathsResponse,
	InspectionRepositoryModulesRefusal,
	InspectionRepositoryModulesResponse,
} from "@carlnotes/contracts/inspectionRepositories"
import type { InspectionPauseReason, RepositoryModule } from "@carlnotes/contracts/inspections"
import { type DbHandle, db } from "@carlnotes/db"
import { loadSucceededInspectionCosts } from "@carlnotes/db/inspectionEstimates"
import { loadInspectionPayer, lockInspectionProvider } from "@carlnotes/db/inspectionExecution"
import { protectedModules } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { decodeReadEvidence } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import { readRepositoryOrPauseReason } from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import {
	measureRepository,
	type RepositoryMeasure,
	toStoredModulePaths,
} from "@carlnotes/pipeline/inspections/measureRepository"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { and, eq, isNull, sql } from "drizzle-orm"

// the Inspection Repository a pick reads: its Topic, GitHub's repository id, its module paths, and its pause
export type PickedInspectionRepository = {
	// the Inspection Repository's inspection model, inspection kind, and repository visibility
	inspectionModel: ReleasedInspectionModel
	inspectionKind: InspectionKind
	ownerId: string
	inspectableBytes: number
	repositoryVisibility: string
	topicId: string
	githubRepositoryId: number
	modulePaths: string[] | null
	pauseReason: InspectionPauseReason | null
}

// preserve refusal details for clients that still handle a size refusal
export type InspectionRepositoryModulesRefused = {
	status: "refused"
	refusal: InspectionRepositoryModulesRefusal
	modules?: RepositoryModule[]
	inspectableBytes?: number
}

/**
 * Reads an Inspection Repository's modules with their sizes at the default branch's commit, with the module paths it picks,
 * their measured size, and the total cost of the Topic's latest succeeded Inspections, which its estimate averages. A
 * repository that reads as archived or unavailable is refused.
 */
export async function readInspectionRepositoryModules(
	inspectionRepository: PickedInspectionRepository,
	reader: RepositoryReader,
): Promise<({ status: "read" } & InspectionRepositoryModulesResponse) | InspectionRepositoryModulesRefused> {
	const measure = await measureInspectionRepository(inspectionRepository, inspectionRepository.modulePaths, reader)
	if ("status" in measure) {
		return measure
	}
	const { modules, inspectableBytes } = measure
	const succeededInspectionCosts = await loadSucceededInspectionCosts(inspectionRepository.topicId)
	return {
		status: "read",
		modules,
		modulePaths: inspectionRepository.modulePaths,
		inspectableFileCount: measure.inspectableFileCount,
		inspectableBytes,
		...(measure.omittedPaths?.length ? { omittedFileCount: measure.omittedPaths.length } : {}),
		succeededInspectionCosts,
	}
}

// Keep the old comparison available only to the run that is already using it.
async function baselineAfterModelChange(transaction: DbHandle, topicId: string): Promise<unknown> {
	const [active] = await transaction
		.select({
			inspectionId: inspections.id,
			baseline: sql<unknown>`${inspectionRepositories.readBaseline}`,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "running")))
	// Drop prior evidence once no active Inspection depends on it.
	if (!active) {
		return { modelChanged: true }
	}
	const previous = decodeReadEvidence(active.baseline, topicId, active.inspectionId)
	return { ...previous.evidence, modelChanged: true, activeInspectionId: active.inspectionId }
}

function canSaveModel(
	repository: PickedInspectionRepository,
	userId: string,
	inspectionModel: ReleasedInspectionModel,
): boolean {
	return userId === repository.ownerId && isInspectionModelAllowed(repository.inspectionKind, inspectionModel)
}

/** Measure only changed paths. A model-only edit must leave even a historical size pause intact. */
export async function saveInspectionSelection(
	repository: PickedInspectionRepository,
	userId: string,
	{ modulePaths: paths, inspectionModel }: { modulePaths?: string[]; inspectionModel?: ReleasedInspectionModel },
): Promise<
	| ({ status: "saved" } & InspectionRepositoryModulePathsResponse)
	| InspectionRepositoryModulesRefused
	| { status: "forbidden" }
> {
	// Reject unauthorized model writes before opening a repository.
	const { topicId, inspectionKind } = repository
	if (inspectionModel && !canSaveModel(repository, userId, inspectionModel)) {
		return { status: "forbidden" }
	}

	// Keep the stored selection when the owner changed only the model.
	const modulePaths = paths ? toStoredModulePaths(paths) : repository.modulePaths
	const measure = paths
		? await measureInspectionRepository(repository, modulePaths, await inspectionRepositoryReader(topicId))
		: null
	if (measure && "status" in measure) {
		return measure
	}
	// Reject unknown paths before changing either selection.
	if (measure?.unknownModulePaths.length) {
		return { status: "refused", refusal: "unknownModulePath" }
	}

	// Only a new workspace selection can clear a historical size pause.
	const clearSizePause = measure ? repository.pauseReason === "oversized" : false
	const workspaceChanges = measure
		? {
				...protectedModules(modulePaths, repository.repositoryVisibility),
				inspectableBytes: measure.inspectableBytes,
				moduleCount: measure.modules.length,
				...(clearSizePause ? { pausedAt: null, pauseReason: null, nextInspectionCheckAt: new Date() } : {}),
			}
		: {}
	const saved = await db.transaction(async (transaction) => {
		// Serialize a model change with admission, ownership changes and the customer's key.
		const matchesTopic = eq(inspectionRepositories.topicId, topicId)
		if (!inspectionModel) {
			await transaction.update(inspectionRepositories).set(workspaceChanges).where(matchesTopic)
			return true
		}
		// Lock the repository only if its owner and kind still match the form.
		const [lockedRepository] = await transaction
			.select({ inspectionModel: inspectionRepositories.inspectionModel })
			.from(inspectionRepositories)
			.where(
				and(
					matchesTopic,
					eq(inspectionRepositories.ownerId, userId),
					eq(inspectionRepositories.inspectionKind, inspectionKind),
				),
			)
			.for("no key update")
		// Check the payer again inside the transaction.
		await lockInspectionProvider(transaction, userId)
		if (!lockedRepository || (await loadInspectionPayer(userId, transaction)) !== "platform") {
			return false
		}
		const modelChanged = lockedRepository.inspectionModel !== inspectionModel
		if (modelChanged) {
			// Preserve the starting model of a legacy run without a pin.
			await transaction
				.update(inspections)
				.set({ pinnedInspectionModel: lockedRepository.inspectionModel })
				.where(
					and(
						eq(inspections.topicId, topicId),
						eq(inspections.status, "running"),
						isNull(inspections.pinnedInspectionModel),
					),
				)
		}

		// Mark a full read without changing history, scheduling, or the last inspected commit.
		if (modelChanged || measure) {
			await transaction
				.update(inspectionRepositories)
				.set({
					...workspaceChanges,
					...(modelChanged
						? { inspectionModel, readBaseline: await baselineAfterModelChange(transaction, topicId) }
						: {}),
				})
				.where(matchesTopic)
		}
		return true
	})
	// Report permission changes without treating them as a GitHub failure.
	if (!saved) {
		return { status: "forbidden" }
	}
	return {
		status: "saved",
		modulePaths,
		inspectableBytes: measure?.inspectableBytes ?? repository.inspectableBytes,
		pauseReason: clearSizePause ? null : repository.pauseReason,
		...(measure?.omittedPaths?.length ? { omittedFileCount: measure.omittedPaths.length } : {}),
	}
}

/**
 * Measures an Inspection Repository's repository at its default branch's commit for the given module paths. A repository
 * that reads as archived or unavailable is refused with that reason, and the pause is left to the reads that set it.
 */
async function measureInspectionRepository(
	inspectionRepository: PickedInspectionRepository,
	modulePaths: string[] | null,
	reader: RepositoryReader,
): Promise<RepositoryMeasure | InspectionRepositoryModulesRefused> {
	// the repository, where a pause reason refuses the read
	const repository = await readRepositoryOrPauseReason(reader, inspectionRepository.githubRepositoryId)
	if ("pauseReason" in repository) {
		return { status: "refused", refusal: repository.pauseReason }
	}

	// the measure at the default branch's commit
	const commitSha = await reader.readDefaultBranchCommit(repository)
	return measureRepository({
		reader,
		inspectionKind: inspectionRepository.inspectionKind,
		repository,
		commitSha,
		modulePaths,
	})
}
