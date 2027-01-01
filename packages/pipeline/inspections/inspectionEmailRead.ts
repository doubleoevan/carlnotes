import { inspectionSummaryGaps, toInspectionCoverageSummary } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { toUnmergedFindingFilter } from "@carlnotes/db/inspectionReports"
import { inspectionFindings, inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm"
import type { EmailInspectionFindingRow, ToInspectionEmailPropsOptions } from "./inspectionEmailContent"
import { toShownReportCard } from "./missedInspectionChecks"
import { restoreFindingServerNames, toSpokenServerNames } from "./serverPlaceholders"

export type EmailInspection = Omit<ToInspectionEmailPropsOptions, "inspectionFindings"> & {
	isPublicRepository: boolean
}

/**
 * Loads the published Inspection and delivery details for its report email.
 */
export async function loadEmailInspection(inspectionId: string): Promise<EmailInspection | null> {
	const [inspectionRow] = await db
		.select({
			topic: { id: topics.id, name: topics.name, imageHash: topics.imageHash },
			githubOwner: inspectionRepositories.githubOwner,
			githubName: inspectionRepositories.githubName,
			status: inspections.status,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
			counts: inspections.findingCounts,
			podcastEpisode: {
				id: podcastEpisodes.id,
				status: podcastEpisodes.status,
				title: podcastEpisodes.title,
				description: podcastEpisodes.description,
				season: podcastEpisodes.season,
				episodeNumber: podcastEpisodes.episodeNumber,
				imageHash: podcastEpisodes.imageHash,
			},
			inspectionKind: inspections.inspectionKind,
			pinnedRepositoryVisibility: inspections.repositoryVisibility,
			currentRepositoryVisibility: inspectionRepositories.repositoryVisibility,
			emailState: inspections.emailState,
			metrics: inspections.recoveryMetrics,
			usage: inspections.findingUsage,
			reportCard: inspections.reportCard,
		})
		.from(inspections)
		.innerJoin(topics, eq(topics.id, inspections.topicId))
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.leftJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
		.where(eq(inspections.id, inspectionId))

	// Preserve the delivery contract for workflows that wait for an episode.
	if (
		inspectionRow?.status !== "succeeded" ||
		inspectionRow.emailState === "sent" ||
		inspectionRow.emailState === "waiting" ||
		(inspectionRow.emailState !== "report" && inspectionRow.podcastEpisode?.status !== "published") ||
		// Require published counts and a pinned commit.
		!inspectionRow.commitSha ||
		(!inspectionRow.emailState && !inspectionRow.counts)
	) {
		return null
	}

	// Include only a published recording.
	const { topic, inspectionKind, githubOwner, githubName, commitSha, commitSubject, counts } = inspectionRow
	const episode = inspectionRow.emailState === "report" ? null : inspectionRow.podcastEpisode
	if (episode && (!episode.title || episode.season === null || episode.episodeNumber === null)) {
		return null
	}

	// name how many areas finished only if the report is partial
	const { reportCard, metrics } = inspectionRow
	const coverageLabel = reportCard && toShownReportCard(reportCard, metrics).coverageLabel
	return {
		isPublicRepository:
			inspectionRow.pinnedRepositoryVisibility === "public" && inspectionRow.currentRepositoryVisibility === "public",
		topic,
		inspectionKind,
		githubOwner,
		githubName,
		commitSha,
		commitSubject,
		counts,
		coverage: [
			...(coverageLabel ? [coverageLabel] : []),
			...toInspectionCoverageSummary(inspectionSummaryGaps(metrics), inspectionRow.usage, metrics),
		],
		podcastEpisode:
			episode?.title && episode.season !== null && episode.episodeNumber !== null
				? { ...episode, title: episode.title, season: episode.season, episodeNumber: episode.episodeNumber }
				: undefined,
	}
}

/**
 * Returns eligible recipients with current repository access.
 */
export async function loadInspectionEmailRecipientUserIds(inspectionId: string): Promise<Set<string>> {
	const sentRows = await db
		.select({ recipientUserId: topicEmailSends.recipientUserId })
		.from(topicEmailSends)
		.where(eq(topicEmailSends.inspectionId, inspectionId))
	return new Set(sentRows.flatMap((sentRow) => (sentRow.recipientUserId ? [sentRow.recipientUserId] : [])))
}

// Restrict private deliveries to the permitted title fields.
const inspectionFindingTitleColumns = {
	impact: inspectionFindings.impact,
	status: inspectionFindings.status,
	severityRank: inspectionFindings.severityRank,
	title: inspectionFindings.title,
	id: inspectionFindings.id,
}
/**
 * Loads the finding titles permitted in restricted report emails.
 */
export async function loadEmailInspectionFindingTitles(
	topicId: string,
): Promise<Pick<EmailInspectionFindingRow, keyof typeof inspectionFindingTitleColumns>[]> {
	const titleRows = await db
		.select(inspectionFindingTitleColumns)
		.from(inspectionFindings)
		.where(toEmailInspectionFindingFilter(topicId))
		.orderBy(desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
	// name no private package server to a recipient who may not read the code
	return titleRows.map((titleRow) => ({ ...titleRow, title: titleRow.title && toSpokenServerNames(titleRow.title) }))
}
// Omit resolved and merged issues from the open count.
function toEmailInspectionFindingFilter(topicId: string): SQL | undefined {
	return and(
		eq(inspectionFindings.topicId, topicId),
		inArray(inspectionFindings.status, ["open", "reopened"]),
		toUnmergedFindingFilter(topicId),
	)
}

/**
 * Loads open findings in report order, breaking ties by the most recent evidence.
 */
export async function loadEmailInspectionFindings(topicId: string): Promise<EmailInspectionFindingRow[]> {
	const findingRows = await db
		.select({
			...inspectionFindingTitleColumns,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			lastSeenCommitSha: inspectionFindings.lastSeenCommitSha,
			privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
		})
		.from(inspectionFindings)
		.where(toEmailInspectionFindingFilter(topicId))
		.orderBy(desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
	return findingRows.map(restoreFindingServerNames)
}
