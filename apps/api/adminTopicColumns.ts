// the admin user's Topic table sorts and totals every column across all pages
import type { OwnerTopicTotals } from "@carlnotes/contracts/activity"
import { dailyFrequencies, frequencies, inspectionKinds } from "@carlnotes/contracts/enums"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { canStartInspectionsOnPush, inspectionOwnerFrequency } from "@carlnotes/contracts/plans"
import { db } from "@carlnotes/db"
import { loadUserAccess } from "@carlnotes/db/quotas"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { scans } from "@carlnotes/db/schema/scans"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { toScanCostWithPodcastEpisode, toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { and, count, eq, gte, inArray, type SQL, sql } from "drizzle-orm"
import { toMillisecondSortColumn, toNameSortColumn, toSortOrder } from "./tableSorts"
import { startOfUtcMonth } from "./topic/quotas"
import { isActiveNonOwnerTopicSubscription } from "./topic/subscriberCounts"

/**
 * Counts every owned Topic once, rounding each Topic's cost before summing it.
 */
export async function loadOwnerTopicTotals(userId: string): Promise<OwnerTopicTotals | undefined> {
	// group subscriptions once, including the owner’s email preference
	const ownedTopicIds = db.select({ id: topics.id }).from(topics).where(eq(topics.ownerId, userId))
	const followers = db
		.select({
			topicId: subscriptions.topicId,
			activeCount:
				sql`count(*) filter(where ${subscriptions.isActive} and ${subscriptions.subscriberUserId}<>${userId})`.as(
					"active_count",
				),
			emailOn:
				sql`bool_and(${subscriptions.isEmailEnabled}) filter(where ${subscriptions.subscriberUserId}=${userId})`.as(
					"email_on",
				),
		})
		.from(subscriptions)
		.where(inArray(subscriptions.topicId, ownedTopicIds))
		.groupBy(subscriptions.topicId)
		.as("followers")

	// read each month's scans and inspections once
	const since = startOfUtcMonth(new Date())
	const scanTotals = db
		.select({
			topicId: scans.topicId,
			scanCount: count().as("scan_count"),
			scanCost: sql`sum(${toScanCostWithPodcastEpisode()})`.as("scan_cost"),
		})
		.from(scans)
		.where(and(inArray(scans.topicId, ownedTopicIds), gte(scans.startedAt, since)))
		.groupBy(scans.topicId)
		.as("scan_totals")

	// include only inspections charged to the owner
	const inspectionTotals = db
		.select({ topicId: inspections.topicId, inspectionCost: sql`sum(${inspections.cost})`.as("inspection_cost") })
		.from(inspections)
		.where(
			and(
				inArray(inspections.topicId, ownedTopicIds),
				eq(inspections.isPlatformSponsored, false),
				gte(inspections.startedAt, since),
			),
		)
		.groupBy(inspections.topicId)
		.as("inspection_totals")

	// exclude inspections from the daily count and count only the owner's emails
	const sentEmails = db.$count(
		topicEmailSends,
		and(
			eq(topicEmailSends.recipientUserId, userId),
			inArray(topicEmailSends.topicId, ownedTopicIds),
			gte(topicEmailSends.sentAt, since),
		),
	)
	const isInspection = db
		.select({ id: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topics.id))
	const isDaily = sql`${inArray(topics.frequency, [...dailyFrequencies])} and not exists ${isInspection}`
	const total = (column: SQL): SQL<number> => sql`coalesce(sum(${column}),0)`.mapWith(Number)

	// return a single row for the table footer
	const [totals] = await db
		.select({
			rowCount: count(),
			scanCount: total(sql`${scanTotals.scanCount}`),
			subscriberCount: total(sql`${followers.activeCount}`),
			publicCount: sql`count(*) filter(where ${topics.visibility}='public')`.mapWith(Number),
			dailyCount: sql`count(*) filter(where ${isDaily})`.mapWith(Number),
			emailOnCount: total(sql`coalesce(${followers.emailOn},true)::int`),
			emailCount: sentEmails,
			costCents: total(
				sql`round(100*(coalesce(${scanTotals.scanCost},0)+coalesce(${inspectionTotals.inspectionCost},0)))`,
			),
		})
		.from(topics)
		.leftJoin(followers, eq(followers.topicId, topics.id))
		.leftJoin(scanTotals, eq(scanTotals.topicId, topics.id))
		.leftJoin(inspectionTotals, eq(inspectionTotals.topicId, topics.id))
		.where(eq(topics.ownerId, userId))
	return totals
}

/**
 * Orders the entire admin subtable by the column the reader selected.
 */
export async function toAdminTopicOrder(userId: string, table: TableQuery): Promise<SQL[]> {
	if (table.sortKey === "schedule") {
		return toSortOrder(table, { schedule: await toScheduleOrder(userId) })
	}
	return toSortOrder(table, toOwnerTopicColumns())
}

// match the counts, defaults and rounding in the Topic rows
function toOwnerTopicColumns(): Record<
	"name" | "scans" | "subscribers" | "created" | "updated" | "visibility" | "emails" | "emailed" | "cost",
	SQL
> {
	const monthStart = startOfUtcMonth(new Date())
	const ownerSubscription = db
		.select({ enabled: subscriptions.isEmailEnabled })
		.from(subscriptions)
		.where(and(eq(subscriptions.topicId, topics.id), eq(subscriptions.subscriberUserId, topics.ownerId)))
	const sentEmails = and(
		eq(topicEmailSends.topicId, topics.id),
		eq(topicEmailSends.recipientUserId, topics.ownerId),
		gte(topicEmailSends.sentAt, monthStart),
	)

	// match the displayed precision and the owner's default email preference
	return {
		name: toNameSortColumn(sql`${topics.name}`),
		scans: db.$count(scans, and(eq(scans.topicId, topics.id), gte(scans.startedAt, monthStart))),
		subscribers: db.$count(subscriptions, and(eq(subscriptions.topicId, topics.id), isActiveNonOwnerTopicSubscription)),
		created: toMillisecondSortColumn(topics.createdAt),
		updated: toMillisecondSortColumn(topics.updatedAt),
		visibility: sql`${topics.visibility}::text`,
		emails: sql`coalesce(${ownerSubscription},true)::int`,
		emailed: db.$count(topicEmailSends, sentEmails),
		cost: sql`round(${toTopicCostSince(topics.id, monthStart)} * 100)`,
	}
}

// rank push first and resolve a saved inspection schedule against the owner's plan
async function toScheduleOrder(userId: string): Promise<SQL> {
	const { plan, isAdmin } = await loadUserAccess(userId)
	const monthlyKinds = inspectionKinds.filter((kind) => inspectionOwnerFrequency(plan, kind, false) === "monthly")
	const isMonthly = inArray(inspectionRepositories.inspectionKind, monthlyKinds)
	const canUsePush = canStartInspectionsOnPush(plan, true, isAdmin)
	const saved = inspectionRepositories.scheduledFrequency

	// keep the plan fallback for a disconnected installation
	const schedule = db
		.select({
			frequency: sql`case
		when ${saved}='push' and ${canUsePush} and ${inspectionRepositories.githubGrantId} is not null then 'push'
		when ${saved}='monthly' or ${isMonthly} then 'monthly' else 'weekly' end`,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topics.id))
	const ranks = sql.join(
		["push", ...frequencies].map((frequency) => sql`${frequency}`),
		sql`, `,
	)
	return sql`array_position(array[${ranks}]::text[],coalesce(${schedule},${topics.frequency}::text))`
}
