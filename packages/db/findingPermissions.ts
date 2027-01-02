// the access checks for a topic's findings: who may see a finding, and who may rate and bookmark one, alone or for
// many topics at once

import { isAdminRole } from "@carlnotes/contracts/enums"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { eq, sql } from "drizzle-orm"
import { toTopicRoleFilter } from "./contentFilters"
import { type DbHandle, db } from "./index"
import {
	activeRecipientSubscription,
	type NotificationTarget,
	notificationRecipientId,
	notificationTargetId,
	toNotificationTargetRows,
} from "./notificationAccess"
import { hasUnconvertedPersonalSources, loadUnconvertedPersonalSourcesTopicIds } from "./personalSourcesAuthority"
import { loadUserAccess } from "./quotas"
import { findings, scans } from "./schema/scans"
import { subscriptions, topics } from "./schema/topics"
import { users } from "./schema/users"
import { assertNever, gatedTopicColumns, loadRoleTopicIds, toTopicEditRole, toTopicRole } from "./topicPermissions"
import {
	hasSubscription,
	isVisibleAfterActivation,
	loadSubscribedTopicIds,
	subscriptionActivatedAt,
} from "./topicSubscriptions"

// the topic columns that decide who may rate the topic
type TopicRatingColumns = Pick<typeof topics.$inferSelect, "id" | "visibility" | "topicKind">

/**
 * Returns whether the user may rate a topic: an owner, a team member, or a subscriber may.
 * If only admins rate the topic's kind, only an admin may.
 */
export async function canRateTopic(
	userId: string | null,
	topic: TopicRatingColumns & Pick<typeof topics.$inferSelect, "ownerId" | "teamId">,
): Promise<boolean> {
	// a signed-out visitor has no account to rate as
	if (!userId) {
		return false
	}
	if (toTopicKindDefinition(topic).areFindingsRatedByAdminsOnly) {
		return isUserAdmin(userId)
	}

	// the owner and every team member may rate, whatever the topic's visibility
	if ((await toTopicRole(userId, topic)) !== null) {
		return true
	}

	// anyone else may rate only as a subscriber
	return isSubscriberRatable(topic.visibility) && hasSubscription(userId, topic.id)
}

/**
 * Returns whether a signed-in user may rate a topic, by the rule of canRateTopic and from values that are loaded.
 */
export function isTopicRatable(
	topic: TopicRatingColumns,
	{ hasRole, isSubscribed, isAdmin }: { hasRole: boolean; isSubscribed: boolean; isAdmin: boolean },
): boolean {
	return toTopicKindDefinition(topic).areFindingsRatedByAdminsOnly
		? isAdmin
		: hasRole || (isSubscriberRatable(topic.visibility) && isSubscribed)
}

/**
 * Returns whether the user is an admin and one of the topics is of a kind that only admins rate.
 * It reads the user's role only if there is such a topic.
 */
export async function canRateAdminRatedTopics(
	userId: string,
	topicRows: Pick<typeof topics.$inferSelect, "topicKind">[],
): Promise<boolean> {
	return (
		topicRows.some((topicRow) => toTopicKindDefinition(topicRow).areFindingsRatedByAdminsOnly) && isUserAdmin(userId)
	)
}

/**
 * Returns whether the user may rate a Topic's memories: the Topic's owner, and a leader of the owning team while the
 * owner is still on it. A team that only holds a share never rates.
 */
export async function canRateTopicMemories(
	userId: string | null,
	topic: Pick<typeof topics.$inferSelect, "ownerId" | "teamId">,
	handle: DbHandle = db,
): Promise<boolean> {
	const editRole = await toTopicEditRole(userId, topic, handle)
	return editRole === "owner" || editRole === "leader"
}

/**
 * Returns whether the user may rate and bookmark findings in each of the topics, by topic id, in two reads however many
 * topics there are. The rules are canRateTopic's and canBookmarkTopic's.
 */
export async function loadTopicFindingPermissions(
	userId: string | null,
	topicRows: TopicRatingColumns[],
): Promise<Map<string, { canRate: boolean; canBookmark: boolean }>> {
	// a visitor may do neither
	if (!userId || topicRows.length === 0) {
		return new Map(topicRows.map((topicRow) => [topicRow.id, { canRate: false, canBookmark: false }]))
	}

	// the topics the user has a role on, the topics they subscribe to, and whether they rate as an admin
	const topicIds = topicRows.map((topicRow) => topicRow.id)
	const [roleTopicIds, subscribedTopicIds, isAdmin] = await Promise.all([
		loadRoleTopicIds(userId, topicIds),
		loadSubscribedTopicIds(userId, topicIds),
		canRateAdminRatedTopics(userId, topicRows),
	])

	// a role allows both, and a subscription allows rating on a topic whose subscribers may rate
	// only admins rate a topic of some kinds, whatever the user's role on the topic
	return new Map(
		topicRows.map((topicRow) => {
			const hasRole = roleTopicIds.has(topicRow.id)
			const isSubscribed = subscribedTopicIds.has(topicRow.id)
			return [
				topicRow.id,
				{ canRate: isTopicRatable(topicRow, { hasRole, isSubscribed, isAdmin }), canBookmark: hasRole },
			]
		}),
	)
}

// whether a subscriber may rate a topic of this visibility. a private topic never has a subscriber
function isSubscriberRatable(visibility: (typeof topics.$inferSelect)["visibility"]): boolean {
	switch (visibility) {
		case "public":
		case "invite":
			return true
		case "private":
			return false
		// a new visibility value fails to compile here
		default:
			return assertNever(visibility)
	}
}

/**
 * A finding has the same rating rule as its topic.
 */
export async function canRateFinding(userId: string, findingId: string): Promise<boolean> {
	const topic = await loadFindingTopic(findingId)
	return topic ? canRateTopic(userId, topic) : false
}

/**
 * Whether the user may bookmark a topic finding. Bookmarks belong to the owner of the topic,
 * so seeing a finding is not enough to pin one.
 */
export async function canBookmarkFinding(userId: string, findingId: string): Promise<boolean> {
	const topic = await loadFindingTopic(findingId)
	return topic ? canBookmarkTopic(userId, topic) : false
}

/**
 * Whether the user may bookmark a topic's findings: its owner and every member of a team that holds it may.
 */
export async function canBookmarkTopic(
	userId: string | null,
	topic: Pick<typeof topics.$inferSelect, "id" | "ownerId" | "teamId">,
): Promise<boolean> {
	return (await toTopicRole(userId, topic)) !== null
}

/**
 * Whether the user may see a topic finding. A signed-out visitor passes it for a public topic alone.
 */
export async function isTopicFindingVisible(userId: string | null, findingId: string): Promise<boolean> {
	// a missing finding is invisible to everyone
	const topic = await loadFindingTopic(findingId)
	if (!topic) {
		return false
	}

	// read each fact the rule needs for this topic alone
	return isFindingTopicVisible({
		userId,
		topic,
		accessReads: {
			isAdmin: () => isUserAdmin(userId),
			hasRole: async () => (await toTopicRole(userId, topic)) !== null,
			hasUnconvertedPersonalSources: () => hasUnconvertedPersonalSources(topic.id),
			loadSubscriptionActivatedAt: async () => (userId ? subscriptionActivatedAt(userId, topic.id) : null),
		},
	})
}

// Check many recipients' Findings with the same rules as a direct read.
export async function loadVisibleNotificationFindings(targets: NotificationTarget[]): Promise<NotificationTarget[]> {
	// Load the role and subscription for the exact recipient and Finding.
	const findingTopics = await db
		.select({
			...gatedTopicColumns,
			scanStartedAt: scans.startedAt,
			findingId: findings.id,
			userId: notificationRecipientId,
			role: users.role,
			hasRole: sql<boolean>`(${toTopicRoleFilter(notificationRecipientId)}) is true`,
			activatedAt: subscriptions.createdAt,
		})
		.from(toNotificationTargetRows(targets))
		.innerJoin(findings, eq(findings.id, notificationTargetId))
		.innerJoin(topics, eq(findings.topicId, topics.id))
		.innerJoin(scans, eq(findings.scanId, scans.id))
		.innerJoin(users, eq(users.id, notificationRecipientId))
		.leftJoin(subscriptions, activeRecipientSubscription)

	// Check Personal sources once per private Topic.
	const privateTopicIds = new Set(
		findingTopics.filter((topic) => topic.visibility === "private").map((topic) => topic.id),
	)
	const unconvertedTopicIds = await loadUnconvertedPersonalSourcesTopicIds([...privateTopicIds])
	const visible: NotificationTarget[] = []
	for (const { userId, findingId, role, hasRole, activatedAt, ...topic } of findingTopics) {
		// Supply only this recipient's facts to the Finding rule.
		const isVisible = await isFindingTopicVisible({
			userId,
			topic,
			accessReads: {
				isAdmin: async () => isAdminRole(role),
				hasRole: async () => hasRole,
				hasUnconvertedPersonalSources: async () => unconvertedTopicIds.has(topic.id),
				loadSubscriptionActivatedAt: async () => activatedAt,
			},
		})
		if (isVisible) {
			visible.push({ userId, targetId: findingId })
		}
	}
	return visible
}

// what the finding rule reads about a user and a finding's topic, each only if the rule comes to it
type FindingTopicAccessReads = {
	isAdmin: () => Promise<boolean>
	hasRole: () => Promise<boolean>
	hasUnconvertedPersonalSources: () => Promise<boolean>
	loadSubscriptionActivatedAt: () => Promise<Date | null>
}

// whether the user may see a finding of this topic, by the topic's visibility and its scan's start time
async function isFindingTopicVisible({
	userId,
	topic,
	accessReads,
}: {
	userId: string | null
	topic: Omit<FindingTopic, "findingId">
	accessReads: FindingTopicAccessReads
}): Promise<boolean> {
	// the owner and every team member see the topic's full history, and a private topic with Personal sources left to
	// convert stays closed to everyone but its owner
	if (await accessReads.hasRole()) {
		const isOpenToRoles = topic.visibility !== "private" || topic.ownerId === userId
		return isOpenToRoles || !(await accessReads.hasUnconvertedPersonalSources())
	}

	// anyone else sees a public topic outright, and a private one only as an admin
	switch (topic.visibility) {
		case "public":
			return true
		// an invite topic opens on a subscription, which a signed-out visitor holds none of
		case "invite":
			if (!userId) {
				return false
			}
			return (
				isVisibleAfterActivation(topic.scanStartedAt, await accessReads.loadSubscriptionActivatedAt()) ||
				(await accessReads.isAdmin())
			)
		// a private topic with Personal sources left to convert stays closed to an admin
		case "private":
			return (await accessReads.isAdmin()) && !(await accessReads.hasUnconvertedPersonalSources())
		// a new visibility value fails to compile here
		default:
			return assertNever(topic.visibility)
	}
}

// whether a user is an admin, who may open any topic that topic:view allows
async function isUserAdmin(userId: string | null): Promise<boolean> {
	return userId !== null && (await loadUserAccess(userId)).isAdmin
}

// a topic finding's topic by its access columns, plus its scan's start time
type FindingTopic = Pick<typeof topics.$inferSelect, keyof typeof gatedTopicColumns> & {
	findingId: string
	scanStartedAt: (typeof scans.$inferSelect)["startedAt"]
}

// the read that maps each finding to its topic and to the scan that produced it
// biome-ignore lint/nursery/useExplicitReturnType: the caller adds the filter to this Drizzle query.
function toFindingTopicQuery() {
	return db
		.select({ ...gatedTopicColumns, scanStartedAt: scans.startedAt, findingId: findings.id })
		.from(findings)
		.innerJoin(topics, eq(findings.topicId, topics.id))
		.innerJoin(scans, eq(findings.scanId, scans.id))
}

// one finding's topic, or undefined if the finding id matches nothing
async function loadFindingTopic(findingId: string): Promise<FindingTopic | undefined> {
	const [topic] = await toFindingTopicQuery().where(eq(findings.id, findingId)).limit(1)
	return topic
}
