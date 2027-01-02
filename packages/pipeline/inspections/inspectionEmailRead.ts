import { inspectionSummaryGaps, toInspectionCoverageSummary } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { toUnmergedFindingFilter } from "@carlnotes/db/inspectionReports"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, desc, eq, inArray, type SQL, sql } from "drizzle-orm"
import {
	type EmailInspectionFindingRow,
	RESTRICTED_EMAIL_TITLE_LIMIT,
	type ToInspectionEmailPropsOptions,
	toChapterOrderedInspectionFindings,
} from "./inspectionEmailContent"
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
 * Finds earlier accepted deliveries for the current page.
 */
export async function loadInspectionEmailRecipientUserIds(
	inspectionId: string,
	userIds: string[],
): Promise<Set<string>> {
	const sentRows = await db
		.select({ recipientUserId: topicEmailSends.recipientUserId })
		.from(topicEmailSends)
		.where(and(eq(topicEmailSends.inspectionId, inspectionId), inArray(topicEmailSends.recipientUserId, userIds)))
	return new Set(sentRows.flatMap((sentRow) => (sentRow.recipientUserId ? [sentRow.recipientUserId] : [])))
}

// Restrict private deliveries to the permitted title fields.
const chapterOrderColumns = {
	impact: inspectionFindings.impact,
	status: inspectionFindings.status,
	severityRank: inspectionFindings.severityRank,
	id: inspectionFindings.id,
}
/**
 * Loads the finding titles permitted in restricted report emails.
 */
export async function loadEmailInspectionFindingTitles(
	topicId: string,
): Promise<Pick<EmailInspectionFindingRow, keyof typeof chapterOrderColumns | "title">[]> {
	return db.transaction(
		async (transaction) => {
			// Keep every link and rank the narrow rows in the same order as the chapters.
			const rows = await transaction
				.select(chapterOrderColumns)
				.from(inspectionFindings)
				.where(toEmailInspectionFindingFilter(topicId))
				.orderBy(desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
			// Select title IDs only after applying the full chapter order.
			const ordered = toChapterOrderedInspectionFindings(rows)
			const titleIds = ordered.slice(0, RESTRICTED_EMAIL_TITLE_LIMIT).map((row) => row.id)
			if (!titleIds.length) {
				return []
			}
			// Decrypt only the displayed titles and conceal private server names.
			const titles = await transaction
				.select({ id: inspectionFindings.id, title: inspectionFindings.title })
				.from(inspectionFindings)
				.where(and(toEmailInspectionFindingFilter(topicId), inArray(inspectionFindings.id, titleIds)))
			const byId = new Map(titles.map(({ id, title }) => [id, title && toSpokenServerNames(title)]))
			return ordered.map((row) => ({ ...row, title: byId.get(row.id) ?? null }))
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}
// Omit resolved and merged issues from the open count.
function toEmailInspectionFindingFilter(topicId: string): SQL | undefined {
	return and(
		eq(inspectionFindings.topicId, topicId),
		inArray(inspectionFindings.status, ["open", "reopened"]),
		toUnmergedFindingFilter(topicId),
	)
}

const EMAIL_FINDINGS_PAGE_SIZE = 100

// Keep PostgreSQL microseconds at the boundary of equal timestamps.
type EmailFindingCursor = { seenAt: string; id: string }

/**
 * Loads open findings in report order, breaking ties by the most recent evidence.
 */
export async function loadEmailInspectionFindings(topicId: string): Promise<EmailInspectionFindingRow[]> {
	return db.transaction(
		async (transaction) => {
			// Public reports show every finding's details. Keep the pages on one snapshot.
			const findings: EmailInspectionFindingRow[] = []
			let cursor: EmailFindingCursor | undefined
			while (true) {
				// Resume the descending timestamp and ascending ID order.
				const { lastSeenAt, id } = inspectionFindings
				const after: SQL | undefined = cursor
					? sql`(${lastSeenAt} < ${cursor.seenAt}::timestamptz or (${lastSeenAt} = ${cursor.seenAt}::timestamptz and ${id} > ${cursor.id}))`
					: undefined
				const rows = await transaction
					.select({
						...chapterOrderColumns,
						title: inspectionFindings.title,
						filePath: inspectionFindings.filePath,
						symbolName: inspectionFindings.symbolName,
						mechanism: inspectionFindings.mechanism,
						startLine: inspectionFindings.startLine,
						endLine: inspectionFindings.endLine,
						lastSeenCommitSha: inspectionFindings.lastSeenCommitSha,
						privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
						seenAt: sql<string>`${lastSeenAt}::text`,
					})
					.from(inspectionFindings)
					.where(and(toEmailInspectionFindingFilter(topicId), after))
					.orderBy(desc(lastSeenAt), asc(id))
					.limit(EMAIL_FINDINGS_PAGE_SIZE)
				// Restore the names only for the confirmed public delivery.
				for (const { seenAt, ...finding } of rows) {
					findings.push(restoreFindingServerNames(finding))
				}
				// Advance only when a full page could have a successor.
				const last = rows.at(-1)
				if (!last || rows.length < EMAIL_FINDINGS_PAGE_SIZE) {
					return findings
				}
				cursor = { seenAt: last.seenAt, id: last.id }
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}
