// what an inspection podcast episode's page reads beside every podcast episode's: the repository line at the podcast
// episode's commit, which chapters are actionable, and what the signed-in user may do with the Topic's Fix Prompts and
// its Inspection Findings
import { actionableInspectionFindingStatuses } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodeChapters, podcastEpisodes } from "@carlnotes/db/schema/podcast"
import type { topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray } from "drizzle-orm"
import { loadInspectionPermissions } from "./inspectionTopicPage"

// the inspection fields of a podcast episode's page
type InspectionPodcastEpisodePageFields = Pick<
	PodcastEpisodePageResponse,
	"canReadFixPrompts" | "canUpdateInspectionFindings" | "actionableChapterPositions"
> & { inspectionRepository?: InspectionRepositoryLineData | null }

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
	if (!isInspectionTopic(topic)) {
		return {}
	}

	// what the user may do, the repository line, and the finding chapters whose finding still needs a fix
	const [inspectionPermissions, inspectionRepository, actionableChapterRows] = await Promise.all([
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
		inspectionRepository,
		actionableChapterPositions: actionableChapterRows.map((chapterRow) => chapterRow.position),
	}
}

// the Topic's repository at the commit of the podcast episode's Inspection, or null if the Topic has no Topic
// Repository. the page shows no Inspection's stage, pause, or failure
async function loadPodcastEpisodeRepositoryLine(
	topicId: string,
	podcastEpisodeId: string,
): Promise<InspectionRepositoryLineData | null> {
	const [repositoryRow] = await db
		.select({
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
		})
		.from(inspectionRepositories)
		.leftJoin(
			podcastEpisodes,
			and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.topicId, inspectionRepositories.topicId)),
		)
		.leftJoin(
			inspections,
			and(eq(inspections.id, podcastEpisodes.inspectionId), eq(inspections.topicId, inspectionRepositories.topicId)),
		)
		.where(eq(inspectionRepositories.topicId, topicId))
	return repositoryRow ? { ...repositoryRow, inspectionStatus: null, pauseReason: null, failureReason: null } : null
}
