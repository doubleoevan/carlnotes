// an editor's pick of a Topic Repository's modules: the picker's read of its modules at the default branch's commit,
// and the save of its module paths, which clears an `oversized` pause unless the tree is over 1 GB

import {
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_TREE_LIMIT_BYTES,
	type InspectionPauseReason,
	type RepositoryModule,
	type TopicRepositoryModulePathsResponse,
	type TopicRepositoryModulesRefusal,
	type TopicRepositoryModulesResponse,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { loadSucceededInspectionCosts } from "@carlnotes/db/inspectionEstimates"
import { topicRepositories } from "@carlnotes/db/schema/inspections"
import {
	measureRepository,
	type RepositoryMeasure,
	toStoredModulePaths,
} from "@carlnotes/pipeline/inspections/measureRepository"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { readRepositoryOrPauseReason } from "@carlnotes/pipeline/inspections/topicRepositoryPause"
import { eq } from "drizzle-orm"

// the Topic Repository a pick reads: its Topic, GitHub's repository id, its module paths, and its pause
export type PickedTopicRepository = {
	topicId: string
	githubRepositoryId: number
	modulePaths: string[] | null
	pauseReason: InspectionPauseReason | null
}

// a refused read or save, with every module and the measured size for a pick over the limit
export type TopicRepositoryModulesRefused = {
	status: "refused"
	refusal: TopicRepositoryModulesRefusal
	modules?: RepositoryModule[]
	inspectableBytes?: number
}

/**
 * Reads a Topic Repository's modules with their sizes at the default branch's commit, with the module paths it picks,
 * their measured size, and the total cost of the Topic's latest succeeded Inspections, which its estimate averages. A
 * repository that reads as archived or unavailable is refused.
 */
export async function readTopicRepositoryModules(
	topicRepository: PickedTopicRepository,
	reader: RepositoryReader,
): Promise<({ status: "read" } & TopicRepositoryModulesResponse) | TopicRepositoryModulesRefused> {
	const measure = await measureTopicRepository(topicRepository, topicRepository.modulePaths, reader)
	if ("status" in measure) {
		return measure
	}
	const { modules, inspectableBytes } = measure
	const succeededInspectionCosts = await loadSucceededInspectionCosts(topicRepository.topicId)
	return {
		status: "read",
		modules,
		modulePaths: topicRepository.modulePaths,
		inspectableBytes,
		succeededInspectionCosts,
	}
}

/**
 * Saves a Topic Repository's module paths, or null for none picked, if what they pick is at or under the inspection
 * size limit, and clears an `oversized` pause unless the tree is over 1 GB. A path that names no detected module and
 * a pick over the limit are refused, and the refusal of a pick over the limit returns every module.
 */
export async function saveTopicRepositoryModulePaths(
	topicRepository: PickedTopicRepository,
	requestedModulePaths: string[],
	reader: RepositoryReader,
): Promise<({ status: "saved" } & TopicRepositoryModulePathsResponse) | TopicRepositoryModulesRefused> {
	// the measure of the new pick
	const modulePaths = toStoredModulePaths(requestedModulePaths)
	const measure = await measureTopicRepository(topicRepository, modulePaths, reader)
	if ("status" in measure) {
		return measure
	}

	// a path that is no module, then a pick over the limit, which returns every module so the picker stays open
	const { modules, inspectableBytes, treeBytes, unknownModulePaths } = measure
	if (treeBytes > INSPECTION_TREE_LIMIT_BYTES && topicRepository.pauseReason !== "oversized") {
		return { status: "refused", refusal: "overTreeLimit" }
	}
	if (unknownModulePaths.length > 0) {
		return { status: "refused", refusal: "unknownModulePath" }
	}
	if (inspectableBytes > INSPECTION_SIZE_LIMIT_BYTES) {
		return { status: "refused", refusal: "overSizeLimit", modules, inspectableBytes }
	}

	// the pick with the workspace count, which clears an oversized pause in the same write unless the archive is still
	// over 1 GB
	const isOversizedCleared = topicRepository.pauseReason === "oversized" && treeBytes <= INSPECTION_TREE_LIMIT_BYTES
	await db
		.update(topicRepositories)
		.set({
			modulePaths,
			inspectableBytes,
			moduleCount: modules.length,
			...(isOversizedCleared ? { pausedAt: null, pauseReason: null } : {}),
		})
		.where(eq(topicRepositories.topicId, topicRepository.topicId))
	const pauseReason = isOversizedCleared ? null : topicRepository.pauseReason
	return { status: "saved", modulePaths, inspectableBytes, pauseReason }
}

/**
 * Measures a Topic Repository's repository at its default branch's commit for the given module paths. A repository
 * that reads as archived or unavailable is refused with that reason, and the pause is left to the reads that set it.
 */
async function measureTopicRepository(
	topicRepository: PickedTopicRepository,
	modulePaths: string[] | null,
	reader: RepositoryReader,
): Promise<RepositoryMeasure | TopicRepositoryModulesRefused> {
	// the repository, where a pause reason refuses the read
	const repository = await readRepositoryOrPauseReason(reader, topicRepository.githubRepositoryId)
	if ("pauseReason" in repository) {
		return { status: "refused", refusal: repository.pauseReason }
	}

	// the measure at the default branch's commit
	const commitSha = await reader.readDefaultBranchCommit(repository)
	return measureRepository({ reader, repository, commitSha, modulePaths })
}
