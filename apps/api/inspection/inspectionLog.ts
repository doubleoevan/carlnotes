// an inspection Topic's Inspection log on its page: its newest Inspections, how many it has, and each one's published
// podcast episode that the reader may listen to
import { inspectionSummaryGaps, toInspectionCoverageSummary } from "@carlnotes/contracts/inspectionReportCards"
import { INSPECTION_LOG_LIMIT } from "@carlnotes/contracts/inspections"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { reportCardWithoutMergedFindings } from "@carlnotes/db/inspectionReports"
import { inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import type { topics } from "@carlnotes/db/schema/topics"
import { toShownReadReasons } from "@carlnotes/pipeline/inspections/missedInspectionChecks"
import { desc, eq, sql } from "drizzle-orm"
import { loadListenablePodcastEpisodes } from "../podcast/helpers"

// the Inspection log fields of an inspection Topic's page
type InspectionLogFields = Required<Pick<TopicResponse, "inspectionLog" | "inspectionLogCount">>

// the reader, null for a visitor, the inspection Topic, and whether the reader may edit it
type LoadInspectionLogOptions = { userId: string | null; topic: typeof topics.$inferSelect; canEdit: boolean }

/**
 * Loads an inspection Topic's newest Inspections, at most INSPECTION_LOG_LIMIT, and how many Inspections it has. A
 * failure reason is an editor's alone. What an own model key paid shows to the person who paid it alone. A podcast
 * episode is a published one that the reader may listen to.
 */
export async function loadInspectionLog({
	userId,
	topic,
	canEdit,
}: LoadInspectionLogOptions): Promise<InspectionLogFields> {
	// the newest Inspections, each with its podcast episode's id and the Topic's count of Inspections
	const inspectionRows = await db
		.select({
			id: inspections.id,
			startedAt: inspections.startedAt,
			status: inspections.status,
			failureReason: inspections.failureReason,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
			findingCounts: inspections.findingCounts,
			readMode: inspections.readMode,
			baseCommitSha: inspections.baseCommitSha,
			readReasons: inspections.readReasons,
			providerPause: inspections.providerPause,
			customerModelCents: inspections.customerModelCents,
			inspectionPayer: inspections.inspectionPayer,
			podcastEpisodeId: podcastEpisodes.id,
			inspectionCount: sql<number>`count(*) over ()`.mapWith(Number),
			recoveryMetrics: inspections.recoveryMetrics,
			findingUsage: inspections.findingUsage,
			reportCard: reportCardWithoutMergedFindings,
			billedUserId: inspections.billedUserId,
		})
		.from(inspections)
		.leftJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
		.where(eq(inspections.topicId, topic.id))
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
		.limit(INSPECTION_LOG_LIMIT)

	// the published podcast episodes among them that the reader may listen to
	const podcastEpisodeIds = new Set(inspectionRows.flatMap(({ podcastEpisodeId }) => podcastEpisodeId ?? []))
	const podcastEpisodeById = await loadListenablePodcastEpisodes({ topic, userId, podcastEpisodeIds })

	// a failure reason belongs to a failed Inspection, and an editor alone reads it
	const inspectionLog = inspectionRows.map(
		({
			podcastEpisodeId,
			inspectionCount: _,
			recoveryMetrics,
			findingUsage,
			reportCard,
			providerPause,
			customerModelCents,
			inspectionPayer,
			billedUserId,
			...inspectionRow
		}) => {
			// show only published reasons and leave encrypted paths on the authorized report page
			const coverage =
				inspectionRow.status === "succeeded" && (recoveryMetrics || findingUsage?.unresolvedLeads)
					? toInspectionCoverageSummary(inspectionSummaryGaps(recoveryMetrics), findingUsage, recoveryMetrics)
					: []
			return {
				...inspectionRow,
				readReasons: toShownReadReasons({ readReasons: inspectionRow.readReasons, reportCard, recoveryMetrics }),
				...(coverage.length ? { coverage } : {}),
				...(userId === billedUserId && inspectionPayer === "customer"
					? { customerModelCents, isProviderPaused: !!providerPause }
					: {}),
				startedAt: inspectionRow.startedAt.toISOString(),
				failureReason: canEdit && inspectionRow.status === "failed" ? inspectionRow.failureReason : null,
				podcastEpisode: podcastEpisodeById.get(podcastEpisodeId ?? "") ?? null,
			}
		},
	)
	return { inspectionLog, inspectionLogCount: inspectionRows[0]?.inspectionCount ?? 0 }
}
