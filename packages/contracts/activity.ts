// the activity page contracts: the owner's topics with their scans, and the subscriptions table

import { z } from "zod"
import { chatMention } from "./chat"
import { frequencies, scanStatuses, scheduledInspectionFrequencies, type TopicFrequency, visibilities } from "./enums"
import { inviteRow, type TopicInviteBadge } from "./invites"
import { tableQuery } from "./pagination"
import { monthlyBudgetCutoff } from "./plans"
import { podcastEpisodeSummary } from "./podcast"
import { profileIdentity } from "./profiles"
import { teamIdentity } from "./teamIdentity"
import { displayEnum } from "./tolerantReads"

// one Scan row in an Activity topic's subtable
const activityScan = z.object({
	id: z.string(),
	// the outcome and, for a failed scan, the recorded reason
	status: displayEnum(scanStatuses),
	error: z.string().nullable(),
	startedAt: z.string(),
	finishedAt: z.string().nullable(),
	// set if the user stopped the scan, which the recap line reads
	stoppedAt: z.string().nullable(),
	// what the scan found and kept, and what it cost with the podcast episode and the film it led to
	foundCount: z.number(),
	keptCount: z.number(),
	costCents: z.number(),
})

export type ActivityScan = z.infer<typeof activityScan>

// one owned-Topic row on the Activity page, including its month Scans for the sub-table
export const ownerTopic = z.object({
	id: z.string(),
	cursor: z.string().optional(),
	name: z.string(),
	// who may see the topic, shown with the same icon the topic page's info card uses
	visibility: z.enum(visibilities),
	// how often a scan topic runs
	frequency: z.enum(frequencies),
	// how often an inspection topic runs. absent for a scan topic, and from an api older than the field
	inspectionFrequency: z.enum(scheduledInspectionFrequencies).optional(),
	// the month-to-date figures and dates the row renders
	monthScanCount: z.number(),
	// what the month's scans found and kept in all, absent from an api older than the fields
	monthFoundCount: z.number().optional(),
	monthKeptCount: z.number().optional(),
	// active subscribers, counted the same way the feed and topic page count them. the owner's own row never counts
	subscriberCount: z.number(),
	createdAt: z.string(),
	updatedAt: z.string(),
	// what the topic cost this month: its scans with what they led to, or an inspection topic's inspections
	monthCostCents: z.number(),
	// how many emails the topic sent this month that resend accepted
	monthEmailCount: z.number(),
	// who owns the topic, and so whose subscription the Emails switch writes
	ownerUserId: z.string(),
	// the owner, and the team that owns the topic if it is one the user may see named
	owner: profileIdentity,
	team: teamIdentity.nullable(),
	// the owner's own subscription decides whether this topic emails them
	isEmailEnabled: z.boolean(),
	// the month's newest scans, up to ACTIVITY_TABLE_PAGE_SIZE of them
	scans: z.array(activityScan),
	// the user's unseen chat room mentions, latest first
	chatMentions: z.array(chatMention),
	// the topic's latest published podcast episode that the user may listen to, null without one
	latestPodcastEpisode: podcastEpisodeSummary.nullable(),
})

export type OwnerTopic = z.infer<typeof ownerTopic>

/**
 * Returns how often an owned topic runs, by its inspections if it is an inspection topic.
 */
export function toOwnerTopicFrequency(topic: OwnerTopic): TopicFrequency {
	return topic.inspectionFrequency ?? topic.frequency
}

// one row of the Activity page's subscriptions table, kept until manually deleted
const subscriptionRow = z.object({
	topicId: z.string(),
	name: z.string(),
	// the byline: the owning team where one exists, otherwise the topic's owner
	owner: profileIdentity,
	team: teamIdentity.nullable(),
	// an invite topic only shows findings from the next scan onward
	visibility: z.enum(visibilities),
	subscribedAt: z.string(),
	isActive: z.boolean(),
	isEmailEnabled: z.boolean(),
	// the invite this row stands for, when the user was invited and has not answered
	inviteId: z.string().nullable(),
	// allow cached rows from before Activity included the sender
	inviterUsername: z.string().nullish(),
	// the topic's latest published podcast episode that the user may listen to, null without one
	latestPodcastEpisode: podcastEpisodeSummary.nullable(),
})

export type SubscriptionRow = z.infer<typeof subscriptionRow>

/**
 * Builds the same pending invitation for the Activity row and the account's badge poll.
 */
export function toTopicInviteBadge(
	subscription: Pick<SubscriptionRow, "inviteId" | "topicId" | "name" | "owner" | "inviterUsername">,
): TopicInviteBadge | null {
	if (!subscription.inviteId) {
		return null
	}
	// use the old byline only for older responses, and leave a deleted sender anonymous
	const { inviteId, topicId, name, owner, inviterUsername } = subscription
	return {
		inviteId,
		topicId,
		topicName: name,
		inviterUsername: inviterUsername === undefined ? owner.username : (inviterUsername ?? "Someone"),
	}
}

// how many rows the Activity payload holds of each of its tables, which is also the largest page a table may ask for
export const ACTIVITY_TABLE_PAGE_SIZE = 50

// the counts over every followed topic and pending invite
const subscriptionCounts = z.object({ rowCount: z.number(), activeCount: z.number(), emailOnCount: z.number() })
export type SubscriptionCounts = z.infer<typeof subscriptionCounts>

// the counts over every sent topic invite, and how many of the invitees follow
const sentInviteCounts = z.object({ rowCount: z.number(), acceptedCount: z.number() })
export type SentInviteCounts = z.infer<typeof sentInviteCounts>

// one page of an Activity table in the order the table asks for, and the user an admin reads
export const activityTableQuery = tableQuery.extend({ userId: z.string().optional() })

// one page of the followed topics, and one page of the sent topic invites
export const activitySubscriptionsPage = z.object({ subscriptions: z.array(subscriptionRow) })
export const activityInvitesPage = z.object({ invites: z.array(inviteRow) })

// one page of a topic's scans this month, in the order the table asks for
export const activityScansPage = z.object({ scans: z.array(activityScan) })

export const activityQuery = z.object({
	userId: z.string().optional(),
	topicsCursor: z.string().min(1).max(512).optional(),
})
export const adminUserTopicsQuery = tableQuery.extend({ cursor: activityQuery.shape.topicsCursor })

export type OwnerTopicTotals = {
	rowCount: number
	scanCount: number
	subscriberCount: number
	publicCount: number
	dailyCount: number
	emailOnCount: number
	emailCount: number
	costCents: number
}

export type OwnedTopicsPage = {
	topics: OwnerTopic[]
	nextCursor: string | null
	totalCount: number
	totals?: OwnerTopicTotals
}

// the Activity payload: whose it is, metered variable spend against the budget, owned topics,
export const activityResponse = z.object({
	// whose activity this is: the user's own, or the user an admin is viewing
	user: profileIdentity,
	// this month's spend in cents, split into scans, chat, podcast episodes, and Inspections, and the monthly budget
	scanSpendCents: z.number(),
	chatSpendCents: z.number(),
	podcastEpisodeSpendCents: z.number(),
	inspectionSpendCents: z.number(),
	budgetCents: z.number(),
	// the monthly budget cutoffs, lowest share first
	monthlyBudgetCutoffs: z.array(monthlyBudgetCutoff),
	topics: z.array(ownerTopic),
	topicsNextCursor: z.string().nullable().optional(),
	topicCount: z.number().optional(),
	// the first page of the followed topics and of the sent invites, newest first, with the counts over all of them. an
	// api older than the counts sends every row
	subscriptions: z.array(subscriptionRow),
	subscriptionCounts: subscriptionCounts.optional(),
	invites: z.array(inviteRow),
	inviteCounts: sentInviteCounts.optional(),
})

export type ActivityResponse = z.infer<typeof activityResponse>

// this month's spend against the budget, with its cutoffs, as the spend meter reads it
export type MonthlySpend = Pick<
	ActivityResponse,
	| "scanSpendCents"
	| "chatSpendCents"
	| "podcastEpisodeSpendCents"
	| "inspectionSpendCents"
	| "budgetCents"
	| "monthlyBudgetCutoffs"
>
