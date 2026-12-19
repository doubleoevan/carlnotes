// an inspection Topic's estimate, and the cost of the scheduled Inspections left this month of a user's inspection
// Topics, which keeps the manual Inspections cutoff below what those Inspections need

import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { SucceededInspectionCost } from "@carlnotes/contracts/inspectionRepositories"
import { isActiveRepository } from "@carlnotes/contracts/inspectionRepositoryChoices"
import {
	type ScheduledInspectionHistoryRow,
	toInspectionEstimateCents,
	toScheduledInspectionCount,
} from "@carlnotes/contracts/inspectionSchedule"
import { INSPECTION_RECORDING_RESERVATION_CENTS } from "@carlnotes/contracts/inspections"
import { PLANS } from "@carlnotes/contracts/plans"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { billingSubscriptions } from "./schema/billing"
import { inspectionModelCalls, inspectionRepositories, inspections } from "./schema/inspections"
import { podcastEpisodes, topicVideos } from "./schema/podcast"
import { topics } from "./schema/topics"
import { users } from "./schema/users"

// how many of a Topic's latest succeeded Inspections scale its estimate
const ESTIMATE_INSPECTION_COUNT = 3

// how many of a Topic's latest Inspections the schedule reads: the latest, and the one before it for a retry
const SCHEDULE_INSPECTION_COUNT = 32

// an inspection Topic as its estimate reads it: its id, its kind, and its measured size
type EstimatedTopic = {
	topicId: string
	inspectionKind: InspectionKind
	inspectionModel: InspectionModel
	inspectableBytes: number
}

type PlannedInspectionWork = {
	bytes: number
	scopeBytes: Record<string, number>
	alias: string
	mode: "full" | "incremental"
}

/**
 * Prices the planned selection from comparable complete Inspections or the kind’s measured defaults.
 */
export async function loadInspectionEstimateCents(
	topicId: string,
	handle: DbHandle = db,
	plannedWork?: PlannedInspectionWork,
): Promise<number | null> {
	// the Inspection Repository's kind and measured size
	const [inspectionRepository] = await handle
		.select({
			inspectionKind: inspectionRepositories.inspectionKind,
			inspectableBytes: inspectionRepositories.inspectableBytes,
			inspectionModel: inspectionRepositories.inspectionModel,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))

	// a Topic that is not an inspection Topic has no estimate
	if (!inspectionRepository) {
		return null
	}
	return toEstimateCents({ topicId, ...inspectionRepository }, handle, plannedWork)
}

/**
 * Returns the cents that the scheduled Inspections left this UTC month of the user's inspection Topics are estimated to
 * cost. A Topic whose Inspection Repository is paused adds nothing.
 */
export async function loadScheduledInspectionCentsLeft(userId: string, now: Date = new Date()): Promise<number> {
	// the user's inspection Topics that are not paused, with their scheduled time, weekday, and week of the month
	const ownedTopics = await db
		.select({
			topicId: inspectionRepositories.topicId,
			inspectionKind: inspectionRepositories.inspectionKind,
			inspectableBytes: inspectionRepositories.inspectableBytes,
			inspectionModel: inspectionRepositories.inspectionModel,
			scheduledTime: topics.scheduledTime,
			scheduledDayOfWeek: topics.scheduledDayOfWeek,
			scheduledWeekOfMonth: inspectionRepositories.scheduledWeekOfMonth,
			plan: users.plan,
			role: users.role,
			pausedAt: inspectionRepositories.pausedAt,
			id: inspectionRepositories.githubRepositoryId,
			priority: inspectionRepositories.repositoryPriority,
			inspectionPayer: billingSubscriptions.inspectionPayer,
			githubGrantId: inspectionRepositories.githubGrantId,
			scheduledFrequency: inspectionRepositories.scheduledFrequency,
		})
		.from(inspectionRepositories)
		.innerJoin(users, eq(users.id, inspectionRepositories.ownerId))
		.leftJoin(billingSubscriptions, eq(billingSubscriptions.userId, inspectionRepositories.ownerId))
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(eq(inspectionRepositories.ownerId, userId))

	// A downgrade can leave more repositories than the owner can run. Count every repository once,
	// including paused ones, and set aside funds only for the same active choices the sweep admits.
	const repositories = [...new Map(ownedTopics.map(({ id, priority }) => [id, { id, priority, name: "" }])).values()]
	const estimatedTopics = ownedTopics.filter(
		({ pausedAt, role, plan, id }) =>
			!pausedAt && (role === "admin" || isActiveRepository({ repositories, limit: PLANS[plan].repositoryLimit }, id)),
	)
	if (estimatedTopics.length === 0) {
		return 0
	}

	// each Topic's scheduled Inspections left this month at its estimate
	const historyByTopicId = await loadInspectionHistories(
		estimatedTopics.map((estimatedTopic) => estimatedTopic.topicId),
	)
	const topicCents = await Promise.all(
		estimatedTopics.map(async (estimatedTopic) => {
			const inspectionHistory = historyByTopicId.get(estimatedTopic.topicId) ?? []
			const scheduledInspectionCount = toScheduledInspectionCount({
				inspectionKind: estimatedTopic.inspectionKind,
				schedule: estimatedTopic,
				plan: estimatedTopic.plan,
				hasInstallation: !!estimatedTopic.githubGrantId,
				inspectionHistory,
				now,
			})
			if (scheduledInspectionCount === 0) {
				return 0
			}
			// An own-key inspection draws only the media reservation from the platform budget.
			const platformCents =
				estimatedTopic.inspectionPayer === "customer"
					? INSPECTION_RECORDING_RESERVATION_CENTS
					: await toEstimateCents(estimatedTopic)
			return scheduledInspectionCount * platformCents
		}),
	)
	return topicCents.reduce((sum, cents) => sum + cents, 0)
}

/**
 * Returns each Topic's latest Inspections, newest first, as the schedule reads them.
 */
export async function loadInspectionHistories(
	topicIds: string[],
	handle: DbHandle = db,
): Promise<Map<string, ScheduledInspectionHistoryRow[]>> {
	// each Topic's latest Inspections, ranked newest first within the Topic
	const inspectionRank = sql<number>`row_number() over (partition by ${inspections.topicId} order by ${inspections.startedAt} desc)`
	const rankedInspections = handle
		.select({
			topicId: inspections.topicId,
			trigger: inspections.trigger,
			status: inspections.status,
			startedAt: inspections.startedAt,
			inspectionRank: inspectionRank.as("inspection_rank"),
		})
		.from(inspections)
		.where(inArray(inspections.topicId, topicIds))
		.as("ranked_inspections")

	// the two newest of each Topic
	const historyRows = await handle
		.select()
		.from(rankedInspections)
		.where(sql`${rankedInspections.inspectionRank} <= ${SCHEDULE_INSPECTION_COUNT}`)
		.orderBy(desc(rankedInspections.startedAt))

	// group them by Topic, keeping the newest first
	const historyByTopicId = new Map<string, ScheduledInspectionHistoryRow[]>()
	for (const { topicId, trigger, status, startedAt } of historyRows) {
		// a row of a deleted Topic is never asked for
		if (topicId === null) {
			continue
		}
		historyByTopicId.set(topicId, [...(historyByTopicId.get(topicId) ?? []), { trigger, status, startedAt }])
	}
	return historyByTopicId
}

// a Topic's estimate for its pick, scaled by its last succeeded Inspections' totals and the sizes they read
async function toEstimateCents(
	estimatedTopic: EstimatedTopic,
	handle: DbHandle = db,
	plannedWork?: PlannedInspectionWork,
): Promise<number> {
	return toInspectionEstimateCents({
		inspectionKind: estimatedTopic.inspectionKind,
		inspectionModel: estimatedTopic.inspectionModel,
		defaultInspectionModel: defaultInspectionModel(),
		succeededInspectionCosts: await loadSucceededInspectionCosts(
			estimatedTopic.topicId,
			handle,
			plannedWork?.mode,
			plannedWork?.alias,
		),
		inspectableBytes: plannedWork?.bytes ?? estimatedTopic.inspectableBytes,
		scopeBytes: plannedWork?.scopeBytes,
	})
}

/**
 * Returns a Topic's latest succeeded Inspections, newest first: the total cost in dollars of each, with its podcast
 * episode and topic video, and the measured size it read, which scale the Topic's estimate.
 */
export async function loadSucceededInspectionCosts(
	topicId: string,
	handle: DbHandle = db,
	mode: "full" | "incremental" = "full",
	readAlias?: string,
): Promise<SucceededInspectionCost[]> {
	// Attribute a missing legacy route only to a compatible platform model.
	const historicalModel = sql`${inspections.findingUsage}->>'inspectionModel'`
	const matchesInspectionModel = sql`${historicalModel}=${inspectionRepositories.inspectionModel}`
	const legacyPremiumCondition = and(
		isNull(inspections.readAlias),
		eq(inspectionRepositories.inspectionModel, "anthropicPremium"),
		eq(inspections.inspectionPayer, "platform"),
		or(isNull(historicalModel), matchesInspectionModel),
	)
	const succeededTotals = await handle
		.select({
			usage: inspections.findingUsage,
			reportCard: inspections.reportCard,
			finderDollars: sql<
				string | null
			>`(select sum(cast(${inspectionModelCalls.measurement}->>'costDollars' as numeric)) from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspections.id} and ${inspectionModelCalls.measurement}->>'role'='finder')`,
			totalCostDollars: sql<string>`${inspections.cost} + ${inspections.customerModelCents}/100.0 + coalesce(${podcastEpisodes.cost}, 0) + coalesce(${topicVideos.cost}, 0)`,
			inspectableBytes: sql<string>`${inspections.inspectableBytes}`,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.leftJoin(billingSubscriptions, eq(billingSubscriptions.userId, inspections.ownerId))
		.leftJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
		.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.status, "succeeded"),
				eq(inspections.inspectionKind, inspectionRepositories.inspectionKind),
				eq(inspections.isPassStoppedAtBudget, false),
				// A resumed success paid only for the remaining work. It cannot price an entire selection.
				isNull(inspections.resumedFrom),
				isNull(inspections.stopRequestedAt),
				isNull(inspections.reportGaps),
				isNotNull(inspections.reportCard),
				eq(inspections.stage, "done"),
				sql`array_position(${inspections.readReasons},'incomplete') is null`,
				sql`${inspections.inspectionPayer}=coalesce(${billingSubscriptions.inspectionPayer},'platform')`,
				readAlias
					? or(eq(inspections.readAlias, readAlias), legacyPremiumCondition)
					: or(and(eq(inspections.inspectionPayer, "platform"), matchesInspectionModel), legacyPremiumCondition),
				sql`not exists (select 1 from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspections.id} and
					(${inspectionModelCalls.pendingCents}>0 or ${inspectionModelCalls.measurement}->>'status'='pending'))`,
				// Tech Stack checks the same dependency set on full and incremental reads
				or(eq(inspections.readMode, mode), eq(inspections.inspectionKind, "upgrades")),
				isNotNull(inspections.inspectableBytes),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(ESTIMATE_INSPECTION_COUNT)
	return succeededTotals.map((inspectionCost) => {
		// Legacy complete reports covered every file in the subject roster recorded on the card.
		const inspectableBytes = Number(inspectionCost.inspectableBytes)
		const priorSubjectUsage = inspectionCost.usage?.bySubject
		const subjectGrades = [
			...(inspectionCost.reportCard?.subjects ?? []),
			...(inspectionCost.reportCard?.ungradedSubjects ?? []),
		]
		const subjectBytes = priorSubjectUsage
			? Object.fromEntries(
					Object.entries(priorSubjectUsage).map(([subjectName, subjectUsage]) => [
						subjectName,
						subjectUsage.scopeBytes,
					]),
				)
			: Object.fromEntries(subjectGrades.map(({ subject: inspectionSubject }) => [inspectionSubject, inspectableBytes]))
		// Retain actual subject charges when present.
		const subjectDollars = priorSubjectUsage
			? Object.fromEntries(
					Object.entries(priorSubjectUsage).map(([subjectName, subjectUsage]) => [subjectName, subjectUsage.dollars]),
				)
			: undefined
		return {
			totalCostDollars: Number(inspectionCost.totalCostDollars),
			inspectableBytes,
			subjectBytes,
			subjectDollars,
			finderDollars: inspectionCost.finderDollars == null ? undefined : Number(inspectionCost.finderDollars),
		}
	})
}
