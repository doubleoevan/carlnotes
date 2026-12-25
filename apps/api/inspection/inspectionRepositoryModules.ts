// measure the selected files and clear a historical size pause on a valid save

import type {
	InspectionRepositoryModulePathsResponse,
	InspectionRepositoryModulesRefusal,
	InspectionRepositoryModulesResponse,
} from "@carlnotes/contracts/inspectionRepositories"
import type { InspectionPauseReason, RepositoryModule } from "@carlnotes/contracts/inspections"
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
	inspectionModel?: import("@carlnotes/contracts/enums").ReleasedInspectionModel
	inspectionKind?: import("@carlnotes/contracts/enums").InspectionKind
	repositoryVisibility?: string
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
		inspectableBytes,
		...(measure.omittedPaths?.length ? { omittedFileCount: measure.omittedPaths.length } : {}),
		succeededInspectionCosts,
	}
}

/**
 * Saves a valid workspace selection and clears a historical size pause.
 * The stored bytes cover only whole files in the bounded selection.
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

	// reject only workspace paths missing from the pinned tree.
	const { modules, inspectableBytes, unknownModulePaths } = measure
	if (unknownModulePaths.length > 0) {
		return { status: "refused", refusal: "unknownModulePath" }
	}

	// clear a historical size pause on a valid selection
	const isOversizedCleared = inspectionRepository.pauseReason === "oversized"
	await db
		.update(inspectionRepositories)
		.set({
			...protectedModules(modulePaths, inspectionRepository.repositoryVisibility ?? "public"),
			inspectableBytes,
			moduleCount: modules.length,
			...(isOversizedCleared ? { pausedAt: null, pauseReason: null, nextInspectionCheckAt: new Date() } : {}),
		})
		.where(eq(inspectionRepositories.topicId, inspectionRepository.topicId))
	const pauseReason = isOversizedCleared ? null : inspectionRepository.pauseReason
	return {
		status: "saved",
		modulePaths,
		inspectableBytes,
		pauseReason,
		...(measure.omittedPaths?.length ? { omittedFileCount: measure.omittedPaths.length } : {}),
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
