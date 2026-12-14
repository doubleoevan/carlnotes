// an editor's pick of an Inspection Repository's modules: the picker's read of its modules at the default branch's
// commit, and the save of its module paths, which clears an `oversized` pause unless the tree is over 1 GB

import type {
	InspectionRepositoryModulePathsResponse,
	InspectionRepositoryModulesRefusal,
	InspectionRepositoryModulesResponse,
} from "@carlnotes/contracts/inspectionRepositories"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_TREE_LIMIT_BYTES,
	type InspectionPauseReason,
	type RepositoryModule,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { loadSucceededInspectionCosts } from "@carlnotes/db/inspectionEstimates"
import { protectedModules } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { readRepositoryOrPauseReason } from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import {
	measureRepository,
	type RepositoryMeasure,
	toStoredModulePaths,
} from "@carlnotes/pipeline/inspections/measureRepository"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { eq } from "drizzle-orm"

// the Inspection Repository a pick reads: its Topic, GitHub's repository id, its module paths, and its pause
export type PickedInspectionRepository = {
	// the Inspection Repository's inspection model, inspection kind, and repository visibility
	inspectionModel?: import("@carlnotes/contracts/enums").InspectionModel
	inspectionKind?: import("@carlnotes/contracts/enums").InspectionKind
	repositoryVisibility?: string
	topicId: string
	githubRepositoryId: number
	modulePaths: string[] | null
	pauseReason: InspectionPauseReason | null
}

// a refused read or save, with every module and the measured size for a pick over the limit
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
		inspectableBytes,
		succeededInspectionCosts,
	}
}

/**
 * Saves an Inspection Repository's module paths, or null for none picked, if what they pick is at or under the inspection
 * size limit, and clears an `oversized` pause unless the tree is over 1 GB. A path that names no detected module and
 * a pick over the limit are refused, and the refusal of a pick over the limit returns every module.
 */
export async function saveInspectionRepositoryModulePaths(
	inspectionRepository: PickedInspectionRepository,
	requestedModulePaths: string[],
	reader: RepositoryReader,
): Promise<({ status: "saved" } & InspectionRepositoryModulePathsResponse) | InspectionRepositoryModulesRefused> {
	// the measure of the new pick
	const modulePaths = toStoredModulePaths(requestedModulePaths)
	const measure = await measureInspectionRepository(inspectionRepository, modulePaths, reader)
	if ("status" in measure) {
		return measure
	}

	// a path that is no module, then a pick over the limit, which returns every module so the picker stays open
	const { modules, inspectableBytes, treeBytes, unknownModulePaths } = measure
	// a tree over 1 GB, unless the repository is already paused as oversized
	if (treeBytes > INSPECTION_TREE_LIMIT_BYTES && inspectionRepository.pauseReason !== "oversized") {
		return { status: "refused", refusal: "overTreeLimit" }
	}
	// then a path that is no module, and a pick over the size limit
	if (unknownModulePaths.length > 0) {
		return { status: "refused", refusal: "unknownModulePath" }
	}
	if (inspectableBytes > INSPECTION_SIZE_LIMIT_BYTES) {
		return { status: "refused", refusal: "overSizeLimit", modules, inspectableBytes }
	}

	// the pick with the workspace count, which clears an oversized pause in the same write unless the archive is still
	// over 1 GB
	const isOversizedCleared =
		inspectionRepository.pauseReason === "oversized" && treeBytes <= INSPECTION_TREE_LIMIT_BYTES
	await db
		.update(inspectionRepositories)
		.set({
			...protectedModules(modulePaths, inspectionRepository.repositoryVisibility ?? "public"),
			inspectableBytes,
			moduleCount: modules.length,
			...(isOversizedCleared ? { pausedAt: null, pauseReason: null } : {}),
		})
		.where(eq(inspectionRepositories.topicId, inspectionRepository.topicId))
	const pauseReason = isOversizedCleared ? null : inspectionRepository.pauseReason
	return { status: "saved", modulePaths, inspectableBytes, pauseReason }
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
