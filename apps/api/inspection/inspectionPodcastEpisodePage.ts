// what an inspection podcast episode's page reads beside every podcast episode's: the repository line at the podcast
// episode's commit, which chapters are actionable, and what the signed-in user may do with the Topic's Fix Prompts and
// its Inspection Findings
import { actionableInspectionFindingStatuses, type TopicRepositoryLine } from "@carlnotes/contracts/inspections"
import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections, topicRepositories } from "@carlnotes/db/schema/inspections"
import { podcastEpisodeChapters, podcastEpisodes } from "@carlnotes/db/schema/podcast"
import type { topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray } from "drizzle-orm"
import { loadInspectionPermissions } from "./inspectionTopicPage"

// the inspection fields of a podcast episode's page
type InspectionPodcastEpisodePageFields = Pick<
	PodcastEpisodePageResponse,
	"canReadFixPrompts" | "canUpdateInspectionFindings" | "actionableChapterPositions"
> & { topicRepository?: TopicRepositoryLine | null }

// the user, null for a visitor, the podcast episode's Topic, and the podcast episode
type LoadInspectionPodcastEpisodePageFieldsOptions = {
	userId: string | null
	topic: typeof topics.$inferSelect
	podcastEpisodeId: string
}

/**
 * Loads the inspection fields of a podcast episode's page, from each finding's status at the read. A Scan's podcast
 * episode has none, and a visitor's read holds no permission.
 */
export async function loadInspectionPodcastEpisodePageFields({
	userId,
	topic,
	podcastEpisodeId,
}: LoadInspectionPodcastEpisodePageFieldsOptions): Promise<InspectionPodcastEpisodePageFields> {
	if (topic.inspectionKind === null) {
		return {}
	}

	// what the user may do, the repository line, and the finding chapters whose finding still needs a fix
	const [inspectionPermissions, topicRepository, actionableChapterRows] = await Promise.all([
		loadInspectionPermissions(userId, topic),
		loadPodcastEpisodeRepositoryLine(topic.id, podcastEpisodeId),
		db
			.select({ position: podcastEpisodeChapters.position })
			.from(podcastEpisodeChapters)
			.innerJoin(inspectionFindings, eq(inspectionFindings.id, podcastEpisodeChapters.inspectionFindingId))
			.where(
				and(
					eq(podcastEpisodeChapters.podcastEpisodeId, podcastEpisodeId),
					inArray(inspectionFindings.status, actionableInspectionFindingStatuses),
				),
			)
			.orderBy(podcastEpisodeChapters.position),
	])
	return {
		...inspectionPermissions,
		topicRepository,
		actionableChapterPositions: actionableChapterRows.map((chapterRow) => chapterRow.position),
	}
}

// the Topic's repository at the commit of the podcast episode's Inspection, or null if the Topic has no Topic
// Repository. the page shows no Inspection's stage, pause, or failure
async function loadPodcastEpisodeRepositoryLine(
	topicId: string,
	podcastEpisodeId: string,
): Promise<TopicRepositoryLine | null> {
	const [repositoryRow] = await db
		.select({
			githubOwner: topicRepositories.githubOwner,
			githubName: topicRepositories.githubName,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
		})
		.from(topicRepositories)
		.leftJoin(
			podcastEpisodes,
			and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.topicId, topicRepositories.topicId)),
		)
		.leftJoin(
			inspections,
			and(eq(inspections.id, podcastEpisodes.inspectionId), eq(inspections.topicId, topicRepositories.topicId)),
		)
		.where(eq(topicRepositories.topicId, topicId))
	return repositoryRow ? { ...repositoryRow, inspectionStatus: null, pauseReason: null, failureReason: null } : null
}
