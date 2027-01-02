// the recorded spend: a user's month, a page of users, one plan's users, or every user since a time, summed from each
// table that bills
import { type Plan, toCentsFromDollars } from "@carlnotes/contracts/plans"
import { and, eq, exists, gte, inArray, isNotNull, not, type SQL, sql } from "drizzle-orm"
import { type AnyPgColumn, type PgTable, unionAll } from "drizzle-orm/pg-core"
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
	// the Inspections that bill the user, whoever started them and whoever owns their Topics now
	inspectionDollars: number
	// other paid calls billed to a user, and every call billed to the platform
	otherDollars: number
	platformDollars: number
}

// a table that bills, the column of the user it bills, and the column of the time it is summed from
type SumCostSinceOptions = { table: PgTable & { cost: AnyPgColumn }; userColumn: AnyPgColumn; timeColumn: AnyPgColumn }

// the kinds of spend that bill a user, as loadSpendSince splits them
const USER_SPEND_KINDS = [
	"scan",
	"chat",
	"podcast_episode",
	"personal_sources",
	"topic_image",
	"inspection",
	"other",
] as const
type UserSpendKind = (typeof USER_SPEND_KINDS)[number]

// the users whose spend a sum keeps: one user, a page of users, or a plan's users without admins. every user if all
// are unset
type BilledUsers = { userId?: string; userIds?: string[]; billedPlan?: Plan }

// one table's cost sum: the table and its scope. the scope is when the spend to sum starts, the users it keeps, and
// the handle that reads it
type CostSumQuery = SumCostSinceOptions & { since: Date; billedUsers: BilledUsers; handle: DbHandle }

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
// an Inspection bills the person who owned its Topic at its start, and its row stays after the Topic is deleted
const INSPECTION_COST_OPTIONS: SumCostSinceOptions = {
	table: inspections,
	userColumn: inspections.billedUserId,
	timeColumn: inspections.startedAt,
}
// the other tables that bill a user: the podcast episodes, the Personal sources summaries, the topic image renders,
// which bill the user that asked for them, and the Topic Post Discussions, which bill the user that started them
const PODCAST_EPISODE_COST_OPTIONS: SumCostSinceOptions = {
	table: podcastEpisodes,
	userColumn: podcastEpisodes.billedUserId,
	timeColumn: podcastEpisodes.createdAt,
}
const PERSONAL_SOURCES_COST_OPTIONS: SumCostSinceOptions = {
	table: personalSourcesSummarySpends,
	userColumn: personalSourcesSummarySpends.userId,
	timeColumn: personalSourcesSummarySpends.createdAt,
}
const TOPIC_IMAGE_COST_OPTIONS: SumCostSinceOptions = {
	table: topicImageRenders,
	userColumn: topicImageRenders.userId,
	timeColumn: topicImageRenders.createdAt,
}
const TOPIC_POST_DISCUSSION_COST_OPTIONS: SumCostSinceOptions = {
	table: topicPostDiscussions,
	userColumn: topicPostDiscussions.userId,
	timeColumn: topicPostDiscussions.createdAt,
}

// whether a spend row is a film or recent updates video charge, including one whose episode has been deleted
const isPodcastEpisodeSpend = inArray(spends.kind, [
	...TOPIC_VIDEO_SPEND_KINDS,
	...RECENT_UPDATES_VIDEO_RECORDING_KINDS,
])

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
		sumCostSince({ ...PODCAST_EPISODE_COST_OPTIONS, ...costSumScope }),
		sumCostSince({ ...PERSONAL_SOURCES_COST_OPTIONS, ...costSumScope }),
		sumCostSince({ ...TOPIC_IMAGE_COST_OPTIONS, ...costSumScope }),
		sumCostSince({ ...TOPIC_POST_DISCUSSION_COST_OPTIONS, ...costSumScope }),
		// subtract the cost in spend rows to get the pre-release film cost
		handle
			.select({ dollars: sql<string>`coalesce(sum(${topicVideos.cost} - ${topicVideos.costInSpendRows}), 0)` })
			.from(topicVideos)
			.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
			.where(
				and(
					toOwnerSpendFilter({
						billedUserColumn: podcastEpisodes.billedUserId,
						isPlatformSponsored: toPlatformSponsoredPodcastEpisodeFilter(handle, podcastEpisodes.inspectionId),
						billedUsers,
					}),
					gte(topicVideos.createdAt, since),
				),
			),
		sumCostSince({ ...INSPECTION_COST_OPTIONS, ...costSumScope }),
		// split dated rows between the user's other calls, the platform, and the user's films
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
 * Sums the spend of every user, or of the given users, recorded since a time in cents, grouped by user: the scan, chat,
 * and Inspection cents, and the cents of every kind of spend together. It leaves out what the platform sponsored, as
 * loadSpendSince does for one user.
 */
export function toSpendByUserQuery(spentSince: Date, userIds?: string[]) {
	// each cost beside the user it bills and its kind. two tables store a float, whose half cents would round to even
	const toCostRows = (
		{ table, userColumn, timeColumn }: SumCostSinceOptions,
		{ spendKind, isPlatformSponsored }: { spendKind: UserSpendKind | SQL<UserSpendKind>; isPlatformSponsored?: SQL },
	) =>
		db
			.select({
				userId: sql<string>`${userColumn}`.as("billed_user_id"),
				spendKind: (typeof spendKind === "string" ? toKindText(spendKind) : spendKind).as("spend_kind"),
				cost: sql<string>`${table.cost}::numeric`.as("cost"),
			})
			.from(table)
			.where(
				and(
					isNotNull(userColumn),
					toBilledUserFilter(userColumn, { userIds }),
					gte(timeColumn, spentSince),
					isPlatformSponsored ? not(isPlatformSponsored) : undefined,
				),
			)

	// a film's cost before its charges had spend rows
	const filmCosts = db
		.select({
			userId: sql<string>`${podcastEpisodes.billedUserId}`.as("billed_user_id"),
			spendKind: toKindText("podcast_episode").as("spend_kind"),
			cost: sql<string>`${topicVideos.cost} - ${topicVideos.costInSpendRows}`.as("cost"),
		})
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.where(
			and(
				isNotNull(podcastEpisodes.billedUserId),
				toBilledUserFilter(podcastEpisodes.billedUserId, { userIds }),
				gte(topicVideos.createdAt, spentSince),
				not(toPlatformSponsoredPodcastEpisodeFilter(db, podcastEpisodes.inspectionId)),
			),
		)

	// every table that bills a user
	const userCosts = unionAll(
		toCostRows(SCAN_COST_OPTIONS, { spendKind: "scan" }),
		toCostRows(CHAT_TURN_COST_OPTIONS, { spendKind: "chat" }),
		toCostRows(INSPECTION_COST_OPTIONS, {
			spendKind: "inspection",
			isPlatformSponsored: eq(inspections.isPlatformSponsored, true),
		}),
		toCostRows(PODCAST_EPISODE_COST_OPTIONS, {
			spendKind: "podcast_episode",
			isPlatformSponsored: toPlatformSponsoredPodcastEpisodeFilter(db, podcastEpisodes.inspectionId),
		}),
		toCostRows(PERSONAL_SOURCES_COST_OPTIONS, { spendKind: "personal_sources" }),
		toCostRows(TOPIC_IMAGE_COST_OPTIONS, { spendKind: "topic_image" }),
		toCostRows(TOPIC_POST_DISCUSSION_COST_OPTIONS, { spendKind: "podcast_episode" }),
		toCostRows(
			{ table: spends, userColumn: spends.userId, timeColumn: spends.createdAt },
			{
				spendKind: sql`case when ${isPodcastEpisodeSpend} then ${toKindText("podcast_episode")} else ${toKindText("other")} end`,
				isPlatformSponsored: eq(spends.isPlatformSponsored, true),
			},
		),
		filmCosts,
	).as("user_costs")

	// one row per user with any spend, each kind rounded to cents before the total adds them, as toSpendCents does
	const toKindCents = (spendKind: UserSpendKind): SQL<number> =>
		sql<number>`round(coalesce(sum(${userCosts.cost}) filter (where ${userCosts.spendKind} = ${toKindText(spendKind)}), 0) * 100)`
	return db
		.select({
			userId: userCosts.userId,
			scanCents: toKindCents("scan").as("scan_cents"),
			chatCents: toKindCents("chat").as("chat_cents"),
			inspectionCents: toKindCents("inspection").as("inspection_cents"),
			totalCents: sql<number>`${sql.join(USER_SPEND_KINDS.map(toKindCents), sql` + `)}`.as("total_cents"),
		})
		.from(userCosts)
		.groupBy(userCosts.userId)
		.as("user_spend")
}

// a kind of spend as a text literal, because a union's columns take the type of their first row
function toKindText(spendKind: UserSpendKind): SQL<UserSpendKind> {
	return sql<UserSpendKind>`${sql.raw(`'${spendKind}'`)}`
}

// sum one table's cost since the start time for the billed users
function sumCostSince(costSumQuery: CostSumQuery): Promise<{ dollars: string }[]> {
	const { table, handle } = costSumQuery
	return handle
		.select({ dollars: sql<string>`coalesce(sum(${table.cost}), 0)` })
		.from(table)
		.where(toCostSinceFilter(costSumQuery))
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
