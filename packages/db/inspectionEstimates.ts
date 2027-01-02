// an inspection Topic's estimate, and the cost of the scheduled Inspections left this month of a user's inspection
// Topics, which keeps the manual Inspections cutoff below what those Inspections need

import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import { inspectionScriptCostRatio, toInspectionEstimateCents } from "@carlnotes/contracts/inspectionEstimates"
import { recheckableInspectionFindingStatuses } from "@carlnotes/contracts/inspectionFindings"
import type { SucceededInspectionCost } from "@carlnotes/contracts/inspectionRepositories"
import { isActiveRepository } from "@carlnotes/contracts/inspectionRepositoryChoices"
import { toScheduledInspectionCount } from "@carlnotes/contracts/inspectionSchedule"
import { INSPECTION_RECORDING_RESERVATION_CENTS } from "@carlnotes/contracts/inspections"
import { PLANS } from "@carlnotes/contracts/plans"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { loadInspectionHistories } from "./inspectionHistories"
import { isInspectionBlocked } from "./inspectionMetadata"
import { loadScheduleChanges } from "./scheduleChanges"
import { billingSubscriptions } from "./schema/billing"
import { inspectionRepositories } from "./schema/inspectionRepositories"
import { inspectionFindings, inspectionModelCalls, inspections } from "./schema/inspections"
import { podcastEpisodes, topicVideos } from "./schema/podcast"
import { topics } from "./schema/topics"
import { users } from "./schema/users"

// how many of a Topic's latest succeeded Inspections scale its estimate
const ESTIMATE_INSPECTION_COUNT = 3

// an inspection Topic as its estimate reads it: its kind, its model, and its measured size
type EstimatedTopic = {
	inspectionKind: InspectionKind
	inspectionModel: InspectionModel
	inspectableBytes: number
}

type PlannedInspectionWork = {
	inspectionModel: InspectionModel
	bytes: number
	scopeBytes: Record<string, number>
	alias: string
	mode: "full" | "incremental"
}

const estimateColumns = {
	inspectionKind: inspectionRepositories.inspectionKind,
	inspectableBytes: inspectionRepositories.inspectableBytes,
	inspectionModel: inspectionRepositories.inspectionModel,
}

/** Price the calendar's full reads together using the same history as a single Topic. */
export async function loadInspectionEstimateCentsByTopicId(
	topicIds: string[],
	handle: DbHandle = db,
): Promise<Map<string, number>> {
	// Skip both reads for a calendar without Inspections.
	if (topicIds.length === 0) {
		return new Map()
	}
	const repositories = await handle
		.select({
			topicId: inspectionRepositories.topicId,
			...estimateColumns,
		})
		.from(inspectionRepositories)
		.where(inArray(inspectionRepositories.topicId, topicIds))

	// Keep each estimate tied to that repository's own model and history.
	const costs = await loadSucceededInspectionCostsByTopicId(topicIds, { handle, readMode: "full" })
	return new Map(repositories.map((row) => [row.topicId, toEstimateCents(row, costs.get(row.topicId) ?? [])]))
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
		.select(estimateColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))

	if (!inspectionRepository) {
		return null
	}

	// the Topic's estimate from its last succeeded Inspections of the planned mode and route
	const succeededInspectionCosts = await loadSucceededInspectionCosts(topicId, {
		handle,
		readMode: plannedWork?.mode,
		readAlias: plannedWork?.alias,
		inspectionModel: plannedWork?.inspectionModel,
	})
	return toEstimateCents(inspectionRepository, succeededInspectionCosts, plannedWork)
}

/**
 * Returns the cents that the scheduled Inspections left this UTC month of the user's inspection Topics are estimated to
 * cost. A Topic whose Inspection Repository is paused adds nothing.
 */
export async function loadScheduledInspectionCentsLeft(userId: string, now: Date = new Date()): Promise<number> {
	// the user's inspection Topics that are not paused, with their scheduled time, weekday, week of the month, and time
	// zone
	const ownedTopics = await db
		.select({
			topicId: inspectionRepositories.topicId,
			...estimateColumns,
			scheduledTime: topics.scheduledTime,
			scheduledDayOfWeek: topics.scheduledDayOfWeek,
			scheduledWeekOfMonth: inspectionRepositories.scheduledWeekOfMonth,
			scheduledTimeZone: topics.scheduledTimeZone,
			plan: users.plan,
			role: users.role,
			pausedAt: inspectionRepositories.pausedAt,
			id: inspectionRepositories.githubRepositoryId,
			priority: inspectionRepositories.repositoryPriority,
			inspectionPayer: billingSubscriptions.inspectionPayer,
			githubGrantId: inspectionRepositories.githubGrantId,
			scheduledFrequency: inspectionRepositories.scheduledFrequency,
			accessChange: inspectionRepositories.accessChange,
			scheduleResumedAt: inspectionRepositories.scheduleResumedAt,
			schedulePausedAt: topics.schedulePausedAt,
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
		(row) =>
			!row.schedulePausedAt &&
			!isInspectionBlocked(row) &&
			(row.role === "admin" || isActiveRepository({ repositories, limit: PLANS[row.plan].repositoryLimit }, row.id)),
	)
	if (estimatedTopics.length === 0) {
		return 0
	}

	// each Topic's scheduled Inspections left this month, less its skips, at its estimate
	const estimatedTopicIds = estimatedTopics.map((estimatedTopic) => estimatedTopic.topicId)
	const historyByTopicId = await loadInspectionHistories(estimatedTopicIds)
	const scheduleChangesByTopicId = await loadScheduleChanges({ now, topicIds: estimatedTopicIds })
	const scheduledTopics = estimatedTopics.flatMap((estimatedTopic) => {
		const scheduledInspectionCount = toScheduledInspectionCount({
			inspectionKind: estimatedTopic.inspectionKind,
			schedule: estimatedTopic,
			scheduleResumedAt: estimatedTopic.scheduleResumedAt,
			scheduleChanges: scheduleChangesByTopicId.get(estimatedTopic.topicId) ?? [],
			plan: estimatedTopic.plan,
			hasInstallation: !!estimatedTopic.githubGrantId,
			inspectionHistory: historyByTopicId.get(estimatedTopic.topicId) ?? [],
			now,
		})
		return scheduledInspectionCount > 0 ? [{ ...estimatedTopic, scheduledInspectionCount }] : []
	})

	// read the past Inspection costs of the Topics the platform pays for
	const platformTopicIds = scheduledTopics
		.filter((scheduledTopic) => scheduledTopic.inspectionPayer !== "customer")
		.map((scheduledTopic) => scheduledTopic.topicId)
	const succeededInspectionCostsByTopicId = await loadSucceededInspectionCostsByTopicId(platformTopicIds)
	return scheduledTopics.reduce((scheduledCents, scheduledTopic) => {
		// an own-key Inspection draws only the media reservation from the platform budget
		const inspectionCents =
			scheduledTopic.inspectionPayer === "customer"
				? INSPECTION_RECORDING_RESERVATION_CENTS
				: toEstimateCents(scheduledTopic, succeededInspectionCostsByTopicId.get(scheduledTopic.topicId) ?? [])
		return scheduledCents + scheduledTopic.scheduledInspectionCount * inspectionCents
	}, 0)
}

// a Topic's estimate for its pick, scaled by its last succeeded Inspections' totals and the sizes they read
function toEstimateCents(
	estimatedTopic: EstimatedTopic,
	succeededInspectionCosts: SucceededInspectionCost[],
	plannedWork?: PlannedInspectionWork,
): number {
	return toInspectionEstimateCents({
		inspectionKind: estimatedTopic.inspectionKind,
		inspectionModel: plannedWork?.inspectionModel ?? estimatedTopic.inspectionModel,
		defaultInspectionModel: defaultInspectionModel(),
		succeededInspectionCosts,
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
	inspectionCostOptions: SucceededInspectionCostsOptions = {},
): Promise<SucceededInspectionCost[]> {
	const succeededInspectionCostsByTopicId = await loadSucceededInspectionCostsByTopicId(
		[topicId],
		inspectionCostOptions,
	)
	return succeededInspectionCostsByTopicId.get(topicId) ?? []
}

/**
 * Counts a Topic's findings that a recheck can change and that have no second check yet.
 */
export async function countUncheckedInspectionFindings(topicId: string): Promise<number> {
	const [uncheckedFindingsRow] = await db
		.select({ findingCount: count() })
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(inspectionFindings.status, recheckableInspectionFindingStatuses),
				isNull(inspectionFindings.fixGuidance),
			),
		)
	return uncheckedFindingsRow?.findingCount ?? 0
}

// the handle that reads, and the read mode, the route and the model of the Inspections that count
type SucceededInspectionCostsOptions = {
	handle?: DbHandle
	readMode?: "full" | "incremental"
	readAlias?: string
	inspectionModel?: InspectionModel
	// true to count only the Inspections that the Topic's owner paid for
	isOnlyPaidByOwner?: boolean
}

// Adjust only the settled writing charge. Keep unknown legacy receipts and customer rates unchanged.
function platformScriptAdjustmentDollars(): ReturnType<typeof sql> {
	const scriptReceipt = inspectionModelCalls.measurement
	const defaultScriptCostRatio = inspectionScriptCostRatio(defaultInspectionModel())
	const previousScriptCostRatio = sql`case
		when ${scriptReceipt}->>'modelId' like 'claude-fable-%' then ${inspectionScriptCostRatio("anthropicPremium")}
		when ${scriptReceipt}->>'modelId' like 'claude-opus-%' then ${inspectionScriptCostRatio("anthropicStandard")}
		when ${scriptReceipt}->>'modelId' like 'gpt-%-astra' then ${inspectionScriptCostRatio("openaiPremium")}
		when ${scriptReceipt}->>'modelId' like 'gpt-%-sol' then ${inspectionScriptCostRatio("openaiStandard")} end`
	// Limit the adjustment to the same indexed, completed Inspections as the finder sum.
	return sql`case when ${inspections.inspectionPayer}='platform' and ${inspections.inspectionKind}<>'security' then
		coalesce((select sum(cast(${scriptReceipt}->>'costDollars' as numeric) * (cast(${defaultScriptCostRatio} as numeric) * 1.0 / cast((${previousScriptCostRatio}) as numeric) - 1))
		from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspections.id} and ${scriptReceipt}->>'role' in ('outline','chapter')),0)
		else 0 end`
}

// each Topic's latest succeeded Inspections' costs, newest first, read for every Topic at once
async function loadSucceededInspectionCostsByTopicId(
	topicIds: string[],
	{
		handle = db,
		readMode = "full",
		readAlias,
		inspectionModel,
		isOnlyPaidByOwner = false,
	}: SucceededInspectionCostsOptions = {},
): Promise<Map<string, SucceededInspectionCost[]>> {
	if (topicIds.length === 0) {
		return new Map()
	}

	// Attribute a missing legacy route only to a compatible platform model.
	const previousInspectionModel = sql`${inspections.findingUsage}->>'inspectionModel'`
	const selectedModel = inspectionModel ?? inspectionRepositories.inspectionModel
	const matchesInspectionModel = sql`${previousInspectionModel}=${selectedModel}`
	const legacyFableReadCondition = and(
		isNull(inspections.readAlias),
		sql`${selectedModel} = 'anthropicPremium'`,
		eq(inspections.inspectionPayer, "platform"),
		or(isNull(previousInspectionModel), matchesInspectionModel),
	)

	// rank each Topic's succeeded Inspections of its current kind and model, newest first
	const inspectionRank = sql<number>`row_number() over (partition by ${inspections.topicId} order by ${inspections.startedAt} desc)`
	const rankedInspections = handle
		.select({
			rankedInspectionId: sql<string>`${inspections.id}`.as("ranked_inspection_id"),
			inspectionRank: inspectionRank.as("inspection_rank"),
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		// join the subscription of the Topic's owner, whose billing choice sets the payer of the next Inspection
		.leftJoin(billingSubscriptions, eq(billingSubscriptions.userId, inspectionRepositories.ownerId))
		.where(
			and(
				inArray(inspections.topicId, topicIds),
				isOnlyPaidByOwner
					? and(
							eq(inspections.billedUserId, inspectionRepositories.ownerId),
							eq(inspections.isPlatformSponsored, false),
						)
					: undefined,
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
					? or(eq(inspections.readAlias, readAlias), legacyFableReadCondition)
					: or(and(eq(inspections.inspectionPayer, "platform"), matchesInspectionModel), legacyFableReadCondition),
				sql`not exists (select 1 from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspections.id} and
					(${inspectionModelCalls.pendingCents}>0 or ${inspectionModelCalls.measurement}->>'status'='pending'))`,
				// Tech Stack checks the same dependency set on full and incremental reads
				or(eq(inspections.readMode, readMode), eq(inspections.inspectionKind, "upgrades")),
				isNotNull(inspections.inspectableBytes),
			),
		)
		.as("ranked_inspections")

	// the latest few of each Topic, with their podcast episode and topic video
	const succeededTotals = await handle
		.select({
			topicId: sql<string>`${inspections.topicId}`,
			findingUsage: inspections.findingUsage,
			estimatedCents: inspections.readEstimateCents,
			actualDollars: sql<string>`${inspections.cost} + ${inspections.customerModelCents}/100.0 + coalesce(${podcastEpisodes.cost}, 0) + coalesce(${topicVideos.cost}, 0)`,
			reportCard: inspections.reportCard,
			finderDollars: sql<
				string | null
			>`(select sum(cast(${inspectionModelCalls.measurement}->>'costDollars' as numeric)) from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspections.id} and ${inspectionModelCalls.measurement}->>'role' in ('finder','fileRead','analysis'))`,
			totalCostDollars: sql<string>`${inspections.cost} + ${inspections.customerModelCents}/100.0 + coalesce(${podcastEpisodes.cost}, 0) + coalesce(${topicVideos.cost}, 0) + ${platformScriptAdjustmentDollars()}`,
			inspectableBytes: sql<string>`${inspections.inspectableBytes}`,
		})
		.from(rankedInspections)
		.innerJoin(inspections, eq(inspections.id, rankedInspections.rankedInspectionId))
		.leftJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
		.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(sql`${rankedInspections.inspectionRank} <= ${ESTIMATE_INSPECTION_COUNT}`)
		.orderBy(desc(inspections.startedAt))

	// group the costs by Topic, newest first
	const succeededInspectionCostsByTopicId = new Map<string, SucceededInspectionCost[]>()
	for (const { topicId, ...inspectionCost } of succeededTotals) {
		succeededInspectionCostsByTopicId.set(topicId, [
			...(succeededInspectionCostsByTopicId.get(topicId) ?? []),
			toSucceededInspectionCost(inspectionCost),
		])
	}
	return succeededInspectionCostsByTopicId
}

// an Inspection's costs as the query reads them
type SucceededInspectionTotals = Pick<typeof inspections.$inferSelect, "reportCard"> & {
	findingUsage: (typeof inspections.$inferSelect)["findingUsage"]
	estimatedCents: number | null
	actualDollars: string
	finderDollars: string | null
	totalCostDollars: string
	inspectableBytes: string
}

// an Inspection's costs with the size and the charges of each subject it read
function toSucceededInspectionCost(inspectionCost: SucceededInspectionTotals): SucceededInspectionCost {
	// Legacy complete reports covered every file in the subject roster recorded on the card.
	const inspectableBytes = Number(inspectionCost.inspectableBytes)
	const priorSubjectUsage = inspectionCost.findingUsage?.bySubject
	const subjectGrades = [
		...(inspectionCost.reportCard?.subjects ?? []),
		...(inspectionCost.reportCard?.ungradedSubjects ?? []),
	]
	const subjectBytes = priorSubjectUsage
		? Object.fromEntries(
				Object.entries(priorSubjectUsage).map(([subjectName, subjectUsage]) => [subjectName, subjectUsage.scopeBytes]),
			)
		: Object.fromEntries(subjectGrades.map(({ subject: inspectionSubject }) => [inspectionSubject, inspectableBytes]))
	// Retain actual subject charges when present.
	const subjectDollars = priorSubjectUsage
		? Object.fromEntries(
				Object.entries(priorSubjectUsage).map(([subjectName, subjectUsage]) => [subjectName, subjectUsage.dollars]),
			)
		: undefined
	// Exclude historical entry reviews from the base that will be priced again for the current selection.
	const reviews = (inspectionCost.findingUsage?.skillMicros ?? 0) / 1e6
	return {
		estimatedCents: inspectionCost.estimatedCents,
		actualCents: Math.round(100 * Number(inspectionCost.actualDollars)),
		totalCostDollars: Math.max(0, Number(inspectionCost.totalCostDollars) - reviews),
		inspectableBytes,
		subjectBytes,
		subjectDollars,
		finderDollars:
			inspectionCost.finderDollars == null ? undefined : Math.max(0, Number(inspectionCost.finderDollars) - reviews),
	}
}
