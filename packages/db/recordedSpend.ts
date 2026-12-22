// the recorded spend: a user's month, a page of users, one plan's users, or every user since a time, summed from each
// table that bills
import { type Plan, toCentsFromDollars } from "@carlnotes/contracts/plans"
import { and, eq, exists, gte, inArray, not, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core"
import { type DbHandle, db } from "./index"
import { startOfUtcMonth } from "./quotas"
import { memoizeInRequest } from "./requestMemo"
import { chatTurns } from "./schema/chat"
import { inspections } from "./schema/inspections"
import { personalSourcesSummarySpends } from "./schema/personalSources"
import { podcastEpisodes, RECENT_UPDATES_VIDEO_RECORDING_KINDS, topicVideos } from "./schema/podcast"
import { scans } from "./schema/scans"
import { spends, TOPIC_VIDEO_SPEND_KINDS } from "./schema/spends"
import { topicImageRenders } from "./schema/topicImages"
import { topicPostDiscussions } from "./schema/topicPosts"
import { users } from "./schema/users"

// recorded dollars by kind. Podcast Episodes include owner-billed films and Topic Post Discussions.
// only the sum across every user includes calls billed to the platform
export type RecordedSpend = {
	scanDollars: number
	chatDollars: number
	podcastEpisodeDollars: number
	personalSourcesDollars: number
	topicImageDollars: number
	// the Inspections billed to the Topic's owner, whoever started them
	inspectionDollars: number
	// other paid calls billed to a user, and every call billed to the platform
	otherDollars: number
	platformDollars: number
}

// a user's scan, chat, and Inspection dollars
export type UserSpendByKind = Pick<RecordedSpend, "scanDollars" | "chatDollars" | "inspectionDollars">

// a table that bills, the column of the user it bills, and the column of the time it is summed from
type SumCostSinceOptions = { table: PgTable & { cost: AnyPgColumn }; userColumn: AnyPgColumn; timeColumn: AnyPgColumn }

// the users whose spend a sum keeps: one user, a page of users, or a plan's users without admins. every user if all
// are unset
type BilledUsers = { userId?: string; userIds?: string[]; billedPlan?: Plan }

// one table's cost sum: the table and its scope. the scope is when the spend to sum starts, the users it keeps, and
// the handle that reads it
type CostSumQuery = SumCostSinceOptions & { since: Date; billedUsers: BilledUsers; handle: DbHandle }

// a sum's dollars, and the user that the dollars bill in a sum per user
type CostSumRow = { dollars: string }
type UserCostSumRow = CostSumRow & { userId: string }

// when the spend to sum starts, the one user whose spend to sum, and the plan whose users to sum without admins.
// every user if both are unset
export type LoadSpendSinceOptions = { since: Date; userId?: string; billedPlan?: Plan }

// the scans, chat turns, and Inspections, each with the user column it bills and the time it is summed from
const SCAN_COST_OPTIONS: SumCostSinceOptions = { table: scans, userColumn: scans.ownerId, timeColumn: scans.startedAt }
const CHAT_TURN_COST_OPTIONS: SumCostSinceOptions = {
	table: chatTurns,
	userColumn: chatTurns.userId,
	timeColumn: chatTurns.createdAt,
}
// an Inspection bills the Topic's owner and keeps its row after the Topic is deleted
const INSPECTION_COST_OPTIONS: SumCostSinceOptions = {
	table: inspections,
	userColumn: inspections.ownerId,
	timeColumn: inspections.startedAt,
}

/**
 * Returns this month's recorded spend for the user, split into scans, chat, and podcast episodes, read at most once per
 * request. A write in the request clears the memo, so a read after a spend row is written sums again.
 */
export function monthlySpendDollars(userId: string): Promise<RecordedSpend> {
	// sum since the start of the UTC month, which the budget resets on, once per request for the user and the month
	const since = startOfUtcMonth(new Date())
	return memoizeInRequest(`monthly-spend:${userId}:${since.toISOString()}`, () => loadSpendSince({ since, userId }))
}

/**
 * Returns the spend recorded since a time for one user, for the users on one plan who are not admins, or for every user,
 * split into scans, chat, podcast episodes, and the rest. Only the sum for every user includes the platform's own
 * spend.
 */
export async function loadSpendSince(
	{ since, userId, billedPlan }: LoadSpendSinceOptions,
	handle: DbHandle = db,
): Promise<RecordedSpend> {
	// sum each table's cost since the start time for the users that its user column bills
	const billedUsers = { userId, billedPlan }
	const costSumScope = { since, billedUsers, handle }

	// count film and recent updates video charges by kind, including charges whose episode has been deleted
	const isPodcastEpisodeSpend = inArray(spends.kind, [
		...TOPIC_VIDEO_SPEND_KINDS,
		...RECENT_UPDATES_VIDEO_RECORDING_KINDS,
	])

	// sum each table's cost since the start time for the billed users
	const [
		[scanSpendRow],
		[chatSpendRow],
		[podcastEpisodeSpendRow],
		[personalSourcesSpendRow],
		[topicImageSpendRow],
		[topicPostDiscussionSpendRow],
		[topicVideoSpendRow],
		[inspectionSpendRow],
		[spendTotalsRow],
	] = await Promise.all([
		sumCostSince({ ...SCAN_COST_OPTIONS, ...costSumScope }),
		sumCostSince({ ...CHAT_TURN_COST_OPTIONS, ...costSumScope }),
		sumCostSince({
			table: podcastEpisodes,
			userColumn: podcastEpisodes.ownerId,
			timeColumn: podcastEpisodes.createdAt,
			...costSumScope,
		}),
		sumCostSince({
			table: personalSourcesSummarySpends,
			userColumn: personalSourcesSummarySpends.userId,
			timeColumn: personalSourcesSummarySpends.createdAt,
			...costSumScope,
		}),
		// the topic image renders bill the user that asked for them
		sumCostSince({
			table: topicImageRenders,
			userColumn: topicImageRenders.userId,
			timeColumn: topicImageRenders.createdAt,
			...costSumScope,
		}),
		// the Topic Post Discussions bill the user that started them
		sumCostSince({
			table: topicPostDiscussions,
			userColumn: topicPostDiscussions.userId,
			timeColumn: topicPostDiscussions.createdAt,
			...costSumScope,
		}),
		// subtract the cost in spend rows to get the pre-release film cost
		handle
			.select({ dollars: sql<string>`coalesce(sum(${topicVideos.cost} - ${topicVideos.costInSpendRows}), 0)` })
			.from(topicVideos)
			.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
			.where(
				and(
					toOwnerSpendFilter({
						billedUserColumn: podcastEpisodes.ownerId,
						isPlatformSponsored: toPlatformSponsoredPodcastEpisodeFilter(handle, podcastEpisodes.inspectionId),
						billedUsers,
					}),
					gte(topicVideos.createdAt, since),
				),
			),
		sumCostSince({ ...INSPECTION_COST_OPTIONS, ...costSumScope }),
		// split dated rows between the owner's other calls, the platform, and the owner's films
		handle
			.select({
				userDollars: sql<string>`coalesce(sum(${spends.cost}) filter (where ${spends.userId} is not null and not (${isPodcastEpisodeSpend})), 0)`,
				platformDollars: sql<string>`coalesce(sum(${spends.cost}) filter (where ${spends.userId} is null), 0)`,
				datedPodcastEpisodeCostDollars: sql<string>`coalesce(sum(${spends.cost}) filter (where ${spends.userId} is not null and ${isPodcastEpisodeSpend}), 0)`,
			})
			.from(spends)
			.where(
				and(
					toOwnerSpendFilter({
						billedUserColumn: spends.userId,
						isPlatformSponsored: sql`${spends.isPlatformSponsored}`,
						billedUsers,
					}),
					gte(spends.createdAt, since),
				),
			),
	])

	// a discussion is the two hosts recorded, and a film is its podcast episode's, so both count as podcast episode
	// spend
	const podcastEpisodeDollars =
		Number(podcastEpisodeSpendRow?.dollars ?? 0) +
		Number(topicPostDiscussionSpendRow?.dollars ?? 0) +
		Number(topicVideoSpendRow?.dollars ?? 0) +
		Number(spendTotalsRow?.datedPodcastEpisodeCostDollars ?? 0)
	return {
		scanDollars: Number(scanSpendRow?.dollars ?? 0),
		chatDollars: Number(chatSpendRow?.dollars ?? 0),
		podcastEpisodeDollars,
		personalSourcesDollars: Number(personalSourcesSpendRow?.dollars ?? 0),
		topicImageDollars: Number(topicImageSpendRow?.dollars ?? 0),
		inspectionDollars: Number(inspectionSpendRow?.dollars ?? 0),
		otherDollars: Number(spendTotalsRow?.userDollars ?? 0),
		platformDollars: Number(spendTotalsRow?.platformDollars ?? 0),
	}
}

/**
 * Returns each user's scan, chat, and Inspection spend recorded since a time, keyed by user id, for a page of users. It
 * keeps the filters of loadSpendSince, so a user's figures match their own monthly spend. A user with no spend has no
 * entry.
 */
export async function loadSpendByUserSince(
	{ since, userIds }: { since: Date; userIds: string[] },
	handle: DbHandle = db,
): Promise<Map<string, UserSpendByKind>> {
	if (userIds.length === 0) {
		return new Map()
	}

	// sum each table's cost since the start time for each of the users, grouped by the user column it bills
	const costSumScope = { since, billedUsers: { userIds }, handle }
	const [scanRows, chatRows, inspectionRows] = await Promise.all([
		sumCostSince({ ...SCAN_COST_OPTIONS, ...costSumScope, isGroupedByUser: true }),
		sumCostSince({ ...CHAT_TURN_COST_OPTIONS, ...costSumScope, isGroupedByUser: true }),
		sumCostSince({ ...INSPECTION_COST_OPTIONS, ...costSumScope, isGroupedByUser: true }),
	])

	// one entry per user with any spend, read from each kind's grouped sums
	const spendByUserId = new Map<string, UserSpendByKind>()
	const spendRowsByKind = [
		["scanDollars", scanRows],
		["chatDollars", chatRows],
		["inspectionDollars", inspectionRows],
	] as const

	// set each kind's dollars on its users' entries
	for (const [spendKind, spendRows] of spendRowsByKind) {
		for (const spendRow of spendRows) {
			// the user's entry, zeros if the user has none yet
			const userSpend = spendByUserId.get(spendRow.userId) ?? { scanDollars: 0, chatDollars: 0, inspectionDollars: 0 }
			userSpend[spendKind] = Number(spendRow.dollars)
			spendByUserId.set(spendRow.userId, userSpend)
		}
	}
	return spendByUserId
}

// sum one table's cost since the start time for the billed users: one sum in all, or one sum per user if grouped by
// the user column it bills
function sumCostSince(costSumQuery: CostSumQuery & { isGroupedByUser: true }): Promise<UserCostSumRow[]>
function sumCostSince(costSumQuery: CostSumQuery): Promise<CostSumRow[]>
function sumCostSince({
	isGroupedByUser = false,
	...costSumQuery
}: CostSumQuery & { isGroupedByUser?: boolean }): Promise<CostSumRow[]> {
	// the table's summed cost, kept to the billed users since the start time
	const { table, userColumn, handle } = costSumQuery
	const dollars = sql<string>`coalesce(sum(${table.cost}), 0)`
	const costSinceFilter = toCostSinceFilter(costSumQuery)
	if (!isGroupedByUser) {
		return handle.select({ dollars }).from(table).where(costSinceFilter)
	}

	// select and group by the user column in a sum per user
	return handle
		.select({ userId: sql<string>`${userColumn}`, dollars })
		.from(table)
		.where(costSinceFilter)
		.groupBy(userColumn)
}

// filter a table's cost to the billed users and the time since. an Inspection or a podcast episode the platform
// sponsored is left out of a sum that names users
function toCostSinceFilter({
	table,
	userColumn,
	timeColumn,
	since,
	billedUsers,
	handle,
}: CostSumQuery): SQL | undefined {
	return and(
		table === inspections
			? toOwnerSpendFilter({
					billedUserColumn: userColumn,
					isPlatformSponsored: eq(inspections.isPlatformSponsored, true),
					billedUsers,
				})
			: table === podcastEpisodes
				? toOwnerSpendFilter({
						billedUserColumn: userColumn,
						isPlatformSponsored: toPlatformSponsoredPodcastEpisodeFilter(handle, podcastEpisodes.inspectionId),
						billedUsers,
					})
				: toBilledUserFilter(userColumn, billedUsers),
		gte(timeColumn, since),
	)
}

// filter a sum by the user column it bills: the one user if one is given, even an empty user id, the page of users,
// and the plan's users
function toBilledUserFilter(
	billedUserColumn: AnyPgColumn,
	{ userId, userIds, billedPlan }: BilledUsers,
): SQL | undefined {
	return and(
		userId !== undefined ? eq(billedUserColumn, userId) : undefined,
		userIds !== undefined ? inArray(billedUserColumn, userIds) : undefined,
		billedPlan !== undefined ? inArray(billedUserColumn, toPlanUserIdQuery(billedPlan)) : undefined,
	)
}

// filter a sum to the billed users, leaving out what the platform sponsored if the sum names users
function toOwnerSpendFilter({
	billedUserColumn,
	isPlatformSponsored,
	billedUsers,
}: {
	billedUserColumn: AnyPgColumn
	isPlatformSponsored: SQL
	billedUsers: BilledUsers
}): SQL | undefined {
	// a sum for every user keeps the platform's own costs
	const billedUserFilter = toBilledUserFilter(billedUserColumn, billedUsers)
	if (!billedUserFilter) {
		return
	}
	return and(billedUserFilter, not(isPlatformSponsored))
}

// whether the Inspection a podcast episode records was sponsored by the platform
function toPlatformSponsoredPodcastEpisodeFilter(handle: DbHandle, inspectionIdColumn: AnyPgColumn): SQL {
	return exists(
		handle
			.select({ id: inspections.id })
			.from(inspections)
			.where(and(eq(inspections.id, inspectionIdColumn), eq(inspections.isPlatformSponsored, true))),
	)
}

/**
 * Returns a subquery of the ids of the users on the plan who are not admins.
 */
export function toPlanUserIdQuery(plan: Plan): SQL {
	return sql`(select ${users.id} from ${users} where ${users.plan} = ${plan} and ${users.role} <> 'admin')`
}

/**
 * Returns a recorded spend in cents, summed across every kind of spend it holds.
 */
export function toSpendCents(recordedSpend: RecordedSpend): number {
	// round each kind's dollars to cents before adding, the way every budget comparison does
	return Object.values(recordedSpend).reduce((spendCents, dollars) => spendCents + toCentsFromDollars(dollars), 0)
}
