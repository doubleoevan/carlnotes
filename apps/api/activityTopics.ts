// the activity rows for a set of topics: each topic's month scans, counts, chat mentions, and latest podcast episode
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import type { ChatMention } from "@carlnotes/contracts/chat"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { and, count, eq, gte, inArray } from "drizzle-orm"
import {
	loadMonthScanTotals,
	loadNewestMonthScans,
	type MonthScanRow,
	type MonthScanTotals,
	toActivityScan,
	toCents,
} from "./activityScans"
import { loadTopicChatMentions } from "./chat/mentions"
import { loadInspectionFrequencies } from "./inspection/inspectionFrequencies"
import { loadLatestPodcastEpisodeSummaries } from "./podcast/latestPodcastEpisodes"
import { startOfUtcMonth } from "./topic/quotas"
import { isActiveNonOwnerTopicSubscription } from "./topic/subscriberCounts"
import { loadTopicOwners, type TopicOwner } from "./topic/topicOwners"

// the topic rows that toActivityTopics reads
type TopicRow = {
	id: string
	ownerId: string
	// the owner, and the team that owns the topic if the signed-in user may see it named
	owner: TopicOwner["owner"]
	team: TopicOwner["team"]
	name: string
	visibility: OwnerTopic["visibility"]
	frequency: OwnerTopic["frequency"]
	// the times the activity list sorts and dates its rows by
	createdAt: Date
	updatedAt: Date
	// what the topic cost this month, as a dollars string, from the cost read every page shares
	monthCostDollars: string
}

// the topics to build rows for, the signed-in user viewing the rows, and the user whose chat mentions the rows show
type LoadTopicsOptions = { topicIds: string[]; signedInUserId: string; mentionUserId?: string | null }

// the user whose owned topics to load, and the signed-in user viewing the rows
type LoadOwnedTopicsOptions = { userId: string; signedInUserId: string }

/**
 * Loads the activity rows of the topics a user owns.
 */
export async function loadOwnedTopics({ userId, signedInUserId }: LoadOwnedTopicsOptions): Promise<OwnerTopic[]> {
	// the ids of the topics that the user owns
	const ownedTopicRows = await db.select({ id: topics.id }).from(topics).where(eq(topics.ownerId, userId))

	// only the user's own view reads the user's chat mentions
	const mentionUserId = signedInUserId === userId ? userId : null
	return loadTopics({
		topicIds: ownedTopicRows.map((ownedTopicRow) => ownedTopicRow.id),
		signedInUserId,
		mentionUserId,
	})
}

/**
 * The activity rows for a given set of topics, whoever owns them. The admin console reads a team's topics through this,
 * so a team's subtable shows its topic activity.
 */
export async function loadTopics({
	topicIds,
	signedInUserId,
	mentionUserId = null,
}: LoadTopicsOptions): Promise<OwnerTopic[]> {
	if (topicIds.length === 0) {
		return []
	}

	// the topic rows themselves with their owner and owning team, their scans' totals and newest scans this month, and
	// how often each inspection topic runs
	const monthStart = startOfUtcMonth(new Date())
	const [topicRowsWithoutOwners, topicOwners, scanTotalsByTopic, scanRows, inspectionFrequencyByTopic] =
		await Promise.all([
			db
				.select({
					id: topics.id,
					ownerId: topics.ownerId,
					name: topics.name,
					visibility: topics.visibility,
					imageHash: topics.imageHash,
					frequency: topics.frequency,
					createdAt: topics.createdAt,
					updatedAt: topics.updatedAt,
					monthCostDollars: toTopicCostSince(topics.id, monthStart),
				})
				.from(topics)
				.where(inArray(topics.id, topicIds)),
			loadTopicOwners(topicIds, signedInUserId),
			loadMonthScanTotals(topicIds),
			loadNewestMonthScans(topicIds),
			loadInspectionFrequencies(topicIds),
		])
	const topicRows = topicRowsWithoutOwners.flatMap((topicRow) => {
		const topicOwner = topicOwners.get(topicRow.id)
		return topicOwner ? [{ ...topicRow, ...topicOwner }] : []
	})
	// the counts each topic column reads, each query checking the topic's own owner
	const subscriberRows = await db
		.select({ topicId: subscriptions.topicId, count: count() })
		.from(subscriptions)
		.innerJoin(topics, eq(subscriptions.topicId, topics.id))
		// count active subscribers other than the owner, by the subscriber count's rule
		.where(and(inArray(subscriptions.topicId, topicIds), isActiveNonOwnerTopicSubscription))
		.groupBy(subscriptions.topicId)
	const emailSendRows = await db
		.select({ topicId: topicEmailSends.topicId, count: count() })
		.from(topicEmailSends)
		.innerJoin(topics, eq(topicEmailSends.topicId, topics.id))
		.where(
			and(
				inArray(topicEmailSends.topicId, topicIds),
				eq(topicEmailSends.recipientUserId, topics.ownerId),
				gte(topicEmailSends.sentAt, monthStart),
			),
		)
		.groupBy(topicEmailSends.topicId)
	const ownerEmailRows = await db
		.select({ topicId: subscriptions.topicId, isEmailEnabled: subscriptions.isEmailEnabled })
		.from(subscriptions)
		.innerJoin(topics, eq(topics.id, subscriptions.topicId))
		.where(and(inArray(subscriptions.topicId, topicIds), eq(subscriptions.subscriberUserId, topics.ownerId)))
	return toActivityTopics({
		topicRows,
		scanRows,
		scanTotalsByTopic,
		inspectionFrequencyByTopic,
		subscriberCountByTopic: new Map(
			subscriberRows.map((subscriberRow) => [subscriberRow.topicId, subscriberRow.count]),
		),
		emailEnabledByTopic: new Map(
			ownerEmailRows.map((ownerEmailRow) => [ownerEmailRow.topicId, ownerEmailRow.isEmailEnabled]),
		),
		emailCountByTopic: new Map(emailSendRows.map((emailSendRow) => [emailSendRow.topicId, emailSendRow.count])),
		mentionByTopic: await loadTopicChatMentions(mentionUserId, topicIds),
		latestPodcastEpisodeByTopic: await loadLatestPodcastEpisodeSummaries(topicRows, signedInUserId),
	})
}

// the rows and the counts that each owned topic row is built from, keyed by topic id
type ToActivityTopicsOptions = {
	topicRows: TopicRow[]
	// each topic's newest scans this month, and the totals over all of them
	scanRows: MonthScanRow[]
	scanTotalsByTopic: Map<string, MonthScanTotals>
	subscriberCountByTopic: Map<string, number>
	// the maps that a caller may leave out, each read as empty
	inspectionFrequencyByTopic?: Map<string, InspectionFrequency>
	emailEnabledByTopic?: Map<string, boolean>
	emailCountByTopic?: Map<string, number>
	mentionByTopic?: Map<string, ChatMention[]>
	latestPodcastEpisodeByTopic?: Map<string, PodcastEpisodeSummary>
}

export function toActivityTopics({
	topicRows,
	scanRows,
	scanTotalsByTopic,
	subscriberCountByTopic,
	inspectionFrequencyByTopic = new Map(),
	emailEnabledByTopic = new Map(),
	emailCountByTopic = new Map(),
	mentionByTopic = new Map(),
	latestPodcastEpisodeByTopic = new Map(),
}: ToActivityTopicsOptions): OwnerTopic[] {
	// group each topic's scans once, then build every row
	const scansByTopic = Map.groupBy(scanRows, (scan) => scan.topicId)
	return topicRows.map((topic) => {
		const topicScans = scansByTopic.get(topic.id) ?? []
		const scanTotals = scanTotalsByTopic.get(topic.id)
		return {
			id: topic.id,
			ownerUserId: topic.ownerId,
			owner: topic.owner,
			team: topic.team,
			name: topic.name,
			visibility: topic.visibility,
			frequency: topic.frequency,
			inspectionFrequency: inspectionFrequencyByTopic.get(topic.id),
			// the month figures and dates the row's columns render
			monthScanCount: scanTotals?.scanCount ?? 0,
			monthFoundCount: scanTotals?.foundCount ?? 0,
			monthKeptCount: scanTotals?.keptCount ?? 0,
			// a topic nobody subscribes to has no row in the count query at all
			subscriberCount: subscriberCountByTopic.get(topic.id) ?? 0,
			createdAt: topic.createdAt.toISOString(),
			updatedAt: topic.updatedAt.toISOString(),
			monthCostCents: toCents(topic.monthCostDollars),
			// the number of emails sent to the topic's owner this month
			monthEmailCount: emailCountByTopic.get(topic.id) ?? 0,
			// the owner holds a subscription to their own topic, and a missing row reads as on, matching the column default
			isEmailEnabled: emailEnabledByTopic.get(topic.id) ?? true,
			chatMentions: mentionByTopic.get(topic.id) ?? [],
			latestPodcastEpisode: latestPodcastEpisodeByTopic.get(topic.id) ?? null,
			scans: topicScans.map(toActivityScan),
		}
	})
}
