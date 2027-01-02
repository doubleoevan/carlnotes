import { toTopicImageOrigin } from "@carlnotes/contracts/enums"
import { skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import { isFixedTopicSetting } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toAttachmentFailureMessage } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { loadPublishedSkill } from "@carlnotes/db/packageSkills"
import { attachments, sources, type topics } from "@carlnotes/db/schema/topics"
import { loadTopicImageForUser } from "@carlnotes/db/topicImages"
import { traceRequestStage } from "@carlnotes/server/monitoringTracing"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { eq, sql } from "drizzle-orm"
import { isAllowed, loadUserAccess } from "../authorization"
import { withAvatarVersion } from "../avatars"
import { loadTopicChatMentions } from "../chat/mentions"
import { loadPrivateInspectionNames } from "../inspection/inspectionTopicNames"
import { loadInspectionTopicPageFields } from "../inspection/inspectionTopicPage"
import { loadPendingTopicInviteEmails } from "../invite/invites"
import { loadTopicPodcast } from "../podcast/helpers"
import { loadPublishedAndNewestPodcastEpisodeRows } from "../podcast/podcastEpisodeRows"
import { loadPageCommentThread } from "../social/pageCommentThread"
import { loadTopicPageTopicPosts } from "../topicPost/topicPostCards"
import { loadTopicAccessAndFindings, loadTopicWithOwner, loadViewableTopic } from "./accessibleFindings"
import { newTopicFindingCount } from "./findings"
import {
	toDailyFrequencyPaused,
	toHomeTopics,
	toInviteAndScanFields,
	toScanHistory,
	toScheduledTimeWithoutSeconds,
	toTeamFields,
} from "./helpers"
import { loadEditorImageRegenerationQuota } from "./imageEdits"
import { loadDirectSubscription } from "./permissions"
import { loadRelatedTopics } from "./relatedTopics"
import { type TopicPageHeadRows, toTopicPageHeadRows } from "./topicPageHeadRows"
import { startTopicScanRowsRead, toTopicScanFields, withLastSuccessfulScan } from "./topicScanRows"
import { toTopicSourceSummary } from "./topicSourceSummary"

// whether the load is a poll reload while a scan runs, which leaves out the related topics, whether the page's reader
// loads the related topics in a read of their own, which leaves them out too, whether the page's head is built from
// the page's rows, which then also read the topic's shown finding count and when its feed last changed, the zero-based
// page of the Topic Posts the page holds or null for none, and whether an owner's invite list is left for a read of
// its own
type LoadTopicPageOptions = {
	isPoll?: boolean
	isRelatedTopicsSeparate?: boolean
	isHeadRead?: boolean
	topicPostsPage?: number | null
	areInvitesDeferred?: boolean
}

// a topic's page, and the rows its head is built from if the load reads them
type TopicPageWithHeadRows = { topicPage: TopicResponse; topicHeadRows: TopicPageHeadRows | null }

/**
 * Loads one topic's page, without its Topic Posts, or null if the topic is missing or not visible to this user.
 * A signed-out visitor may view a public topic, with no consumed state and no owner extras.
 */
export async function loadTopicPage(userId: string | null, topicId: string): Promise<TopicResponse | null> {
	const topicPage = (await loadTopicPageWithHeadRows(userId, topicId, { topicPostsPage: null }))?.topicPage ?? null
	// Internal editor reads reconcile every pending address when saving.
	if (topicPage?.isTopicOwner && topicPage.inviteCursor) {
		topicPage.inviteEmails = await loadPendingTopicInviteEmails(topicId)
	}
	return topicPage
}

/**
 * Loads one topic's page as loadTopicPage does, with the rows its head is built from if the options ask for them.
 */
export async function loadTopicPageWithHeadRows(
	userId: string | null,
	topicId: string,
	{
		isPoll = false,
		isRelatedTopicsSeparate = false,
		isHeadRead = false,
		topicPostsPage = 0,
		areInvitesDeferred = false,
	}: LoadTopicPageOptions = {},
): Promise<TopicPageWithHeadRows | null> {
	// load the topic behind the visibility gate. a hidden topic looks identical to a missing one
	const topic = await traceRequestStage("topic_page.gate", () => loadViewableTopic(userId, topicId))
	if (!topic) {
		return null
	}

	// the newest page of scans and the scan ids for its podcast episodes
	const { scanRowsRead, pageScanIds } = startTopicScanRowsRead({ topic, userId, isHeadRead })

	// the user's access with the findings and the page's reactions, and the podcast, which shares the reactions read
	const { topicAccessAndFindings, topicPodcast } = startTopicFindingsAndPodcastReads({
		topic,
		userId,
		isPoll,
		pageScanIds,
	})

	// the page's independent reads run together. an owner's deferred invite list is read before the editor opens
	const isTopicOwner = topic.ownerId === userId
	const ownerDetailsPermission = isAllowed(userId, "topic:viewOwnerDetails", topic)
	const areOwnerInvitesDeferred = areTopicOwnerInvitesDeferred({ isTopicOwner, areInvitesDeferred })
	const [
		// the user's access with the findings and the topic's own reactions, then the sources, the attachments, and the scans
		{ isAdmin, topicFindings, reactions },
		topicSourceRows,
		rawAttachmentRows,
		scanRows,
		// the user's subscription, the owner-only extras, the owner, and the team
		directSubscription,
		inviteAndScanFields,
		topicWithOwner,
		teamFields,
		// whether a daily frequency is paused, what the user may do and see on the topic, the podcast, and the related
		// topics
		isDailyFrequencyPaused,
		canRate,
		canRateTopicMemories,
		canEdit,
		canViewOwnerDetails,
		{ podcast, latestPodcastEpisode, topicPodcastEpisodeVideoCards, podcastEpisodeByScanId },
		relatedTopics,
		commentThread,
		topicImageForUser,
		topicPostCards,
		// the editor's regenerations this month, the user's unseen chat mentions, and the admin's home topics
		imageRegenerationQuota,
		chatMentionsByTopicId,
		homeTopics,
		// an inspection Topic's kind, repository line, and what the user may do there
		inspectionTopicPageFields,
	] = await traceRequestStage("topic_page.reads", () =>
		Promise.all([
			// the user's access and the findings it gates
			topicAccessAndFindings,
			// avoid reading and decrypting attachment text for readers who see only metadata
			db.select().from(sources).where(eq(sources.topicId, topic.id)),
			ownerDetailsPermission.then((canViewOwnerDetails) => loadTopicAttachmentRows(topic.id, canViewOwnerDetails)),
			// the scans newest first, with the reader's Journal groups, the last recap, and the month's cost on the first row
			scanRowsRead,
			// this user's own subscription state. a signed-out visitor subscribes to nothing
			userId ? loadDirectSubscription(userId, topic.id) : null,
			// the owner-only extras: the invite list, the manual scan quota, and whether their spend is past the manual
			// scans cutoff or used up
			toInviteAndScanFields(userId, topic, isTopicOwner, areOwnerInvitesDeferred),
			// the topic with its owner's username, avatar and profile page id, from the gate's read
			loadTopicWithOwner(topic.id),
			// the team fields, read once: the badge, the user's membership, and the byline credit all follow from them
			toTeamFields(topic.id, topic.teamId, userId),
			// whether the owner's daily topics outgrew their plan, and what this user may do here
			toDailyFrequencyPaused(topic, isTopicOwner),
			isAllowed(userId, "topic:rate", topic),
			isAllowed(userId, "topicMemory:rate", topic),
			isAllowed(userId, "topic:edit", topic),
			ownerDetailsPermission,
			// the topic's podcast, and each listed scan's podcast episode for the scan history
			topicPodcast,
			// the most related topics that the user may open, none for a poll reload or a reader who loads them separately
			isPoll || isRelatedTopicsSeparate ? [] : loadRelatedTopics(topic, userId),
			// the first page of the topic's comment thread, none for a poll reload
			isPoll ? undefined : loadPageCommentThread({ userId, topic, target: { kind: "topic", id: topic.id } }),
			// the image row for its origin and whether the user reported it
			userId ? loadTopicImageForUser(topic.id, userId) : null,
			// one page of the topic's published Topic Posts and the user's own drafts
			loadTopicPostsPageUnlessSkipped({ userId, topicId: topic.id, isPoll, topicPostsPage }),
			// the editor's regenerations this month, read for an editor alone
			loadImageRegenerationQuotaForEditor(userId, topic),
			// the user's unseen chat room mentions, for the count badge on the page's title
			loadTopicChatMentions(userId, [topic.id]),
			// where the topic sits in the Home topics, and the section itself, for an admin alone
			loadHomeTopicsForUser(userId, topic.homeOrder),
			// an inspection Topic's fields, none for a Topic that runs Scans
			loadInspectionTopicPageFields(userId, topic),
		]),
	)

	// every later scan reads the generated context, so the owner and admins see the context to edit, and nobody else does.
	// the owner and admins also see why a failed attachment failed, as a message instead of the recorded reason
	const attachmentRows = rawAttachmentRows.map(({ error, ...attachment }) => ({
		...attachment,
		failureMessage: canViewOwnerDetails && attachment.status === "failed" ? toAttachmentFailureMessage(error) : null,
	}))
	// a stopped scan is left out of the history and the last-succeeded scan. the month's cost still counts it.
	// each scan in the history gets its published podcast episode
	const scanHistory = toScanHistory(scanRows, canViewOwnerDetails).map((topicScan) => ({
		...topicScan,
		podcastEpisode: podcastEpisodeByScanId.get(topicScan.id) ?? null,
	}))

	// the owner-only extras, unpacked from their grouped read
	const { inviteRows, inviteCursor, manualScansRemaining, manualScanLimit, isManualScanPaused, isSpendExhausted } =
		inviteAndScanFields

	// the schedule section's scan fields, the month's cost, the page of scans, and the Journal's count
	const { lastSucceededTopicScan, scanSummary, lastScanDurationMs, monthCostDollars, scansPage, topicMemoryCount } =
		toTopicScanFields({
			scanRows,
			scanHistory: await withLastSuccessfulScan(
				topic.id,
				scanHistory,
				scanRows[0]?.scanCount ?? 0,
				canViewOwnerDetails,
			),
			canViewOwnerDetails,
		})

	// a Source that has not passed its screen is only seen by someone who may edit the list.
	// an editor's save deletes every source it does not list, so hiding a row from them would delete it
	const visibleTopicSourceRows = topicSourceRows.filter(
		(topicSource) => topicSource.status === "ready" || isAdmin || canEdit,
	)

	// the owner's identity, from the topic's read with its owner, which the gate's read already found
	if (!topicWithOwner) {
		return null
	}
	const { userId: ownerUserId, username, avatarSource, avatarKey } = topicWithOwner.owner
	const privateNames = await loadPrivateInspectionNames(userId ? [topic] : [])
	const topicPage: TopicResponse = {
		topicKind: topic.topicKind,
		packageSkill: topic.packageSkill,
		skillVersion: topic.skillVersion,
		publishedSkill: await readSkill(topic),
		// the topic identity and its editable fields
		id: topic.id,
		name: privateNames.get(topic.id) ?? topic.name,
		owner: withAvatarVersion({ userId: ownerUserId, username, avatarSource, avatarKey }),
		prompt: topic.prompt,
		tags: topic.tags,
		frequency: topic.frequency,
		scheduledTime: toScheduledTimeWithoutSeconds(topic.scheduledTime),
		scheduledDayOfWeek: topic.scheduledDayOfWeek,
		scheduledWeekOfMonth: topic.scheduledWeekOfMonth,
		scheduledTimeZone: topic.scheduledTimeZone,
		scheduleVersion: topic.scheduleVersion,
		isSchedulePaused: topic.schedulePausedAt !== null,
		maxTopicFindings: topic.maxTopicFindings,
		visibility: topic.visibility,
		// what this user may do with the topic
		isTopicOwner,
		isDailyFrequencyPaused,
		isSubscribed: directSubscription?.isActive === true,
		chatMentions: chatMentionsByTopicId.get(topic.id) ?? [],
		canRate,
		canEdit,
		canReadPersonalSources:
			canEditTopicSources({ topic, canEdit }) ||
			topicSourceRows.some((source) => userId !== null && source.personalSourcesUserId === userId),
		newCount: newTopicFindingCount(topicFindings),
		subscriberCount: topic.subscriberCount,
		viewerCount: topic.viewerCount,
		// the schedule details
		createdAt: topic.createdAt.toISOString(),
		lastScanAt: lastSucceededTopicScan?.startedAt ?? null,
		lastScanDurationMs,
		monthCostDollars,
		scanSummary,
		// everything connected to the topic
		attachments: attachmentRows,
		sources: visibleTopicSourceRows.flatMap(toTopicSourceSummary),
		scans: scanHistory,
		scansPage,
		topicMemoryCount,
		canRateTopicMemories,
		podcast,
		topicPodcastEpisodeVideoCards,
		latestPodcastEpisode,
		// the topic's image urls, null until its first render lands, and null for a user who reported this image
		image: topicImageForUser?.isReportedByUser ? null : toTopicImageUrlsOrNull(topic.id, topic.imageHash),
		imageRegenerationQuota,
		imageOrigin: canEdit ? toTopicImageOrigin(topicImageForUser?.topicImage?.origin ?? null) : null,
		imagePrompt: canEdit ? (topicImageForUser?.topicImage?.imagePrompt ?? null) : null,
		findings: topicFindings,
		invites: inviteRows,
		inviteCursor,
		areInvitesDeferred: areOwnerInvitesDeferred,
		manualScansRemaining,
		manualScanLimit,
		isManualScanPaused,
		isSpendExhausted,
		...teamFields,
		isOnTeam: topic.teamId !== null,
		...homeTopics,
		relatedTopics,
		reactions,
		commentThread,
		// whoever may edit the topic may publish a Topic Post on it
		topicPosts: topicPostCards && { topicPosts: topicPostCards.topicPosts, canPublish: canEdit },
		topicPostsPage: topicPostCards?.position,
		...inspectionTopicPageFields,
	}

	// the head's rows, if the load reads them
	const topicHeadRows = isHeadRead
		? toTopicPageHeadRows({
				topicWithOwner,
				topicSourceRows,
				scanRows,
				lastScanId: lastSucceededTopicScan?.id,
				topicFindings,
				hasPublishedPodcastEpisode: Boolean(podcast?.publicFeedUrl),
			})
		: null
	return { topicPage, topicHeadRows }
}

// the topic, the user, whether the read is a poll reload, which reads no page reactions of its own, and the ids of the
// scans a page of the scan history lists, if the page holds one page
type StartTopicFindingsAndPodcastReadsOptions = {
	topic: typeof topics.$inferSelect
	userId: string | null
	isPoll: boolean
	pageScanIds?: Promise<ReadonlySet<string>>
}

// the topic page's findings read with its reactions, and its podcast, started together. the published podcast episodes
// are read once for the podcast and for the reaction read, which includes them for the film cards
function startTopicFindingsAndPodcastReads({
	topic,
	userId,
	isPoll,
	pageScanIds,
}: StartTopicFindingsAndPodcastReadsOptions): {
	topicAccessAndFindings: ReturnType<typeof loadTopicAccessAndFindings>
	topicPodcast: ReturnType<typeof loadTopicPodcast>
} {
	// a failed podcast episode read fails the podcast, so the reaction read goes on without those targets.
	// Include only the episodes shown with this page of scans and the podcast preview.
	const publishedAndNewestPodcastEpisodeRows = isPodcastEpisodeRecordingConfigured()
		? Promise.resolve(pageScanIds).then((scanIds) => loadPublishedAndNewestPodcastEpisodeRows(topic, userId, scanIds))
		: undefined
	const podcastEpisodeReactionTargets = publishedAndNewestPodcastEpisodeRows?.then(
		({ publishedPodcastEpisodeRows }) =>
			publishedPodcastEpisodeRows.map(({ id }) => ({ kind: "podcastEpisode" as const, id })),
		() => [],
	)

	// the findings with the page's reactions, which the podcast's film cards read from
	const topicAccessAndFindings = loadTopicAccessAndFindings({
		topic,
		userId,
		pageSocialTarget: isPoll ? undefined : { kind: "topic", id: topic.id },
		extraReactionTargets: podcastEpisodeReactionTargets,
	})
	const topicPodcast = loadTopicPodcast(topic, userId, {
		publishedAndNewestPodcastEpisodeRows,
		pageReactionRead: topicAccessAndFindings,
		pageScanIds,
	})
	return { topicAccessAndFindings, topicPodcast }
}

// the regenerations this month of a user who may edit the topic, and null for anyone else. the edit check shares the
// request's one read of the user's topic role
async function loadImageRegenerationQuotaForEditor(
	userId: string | null,
	topic: typeof topics.$inferSelect,
): Promise<TopicResponse["imageRegenerationQuota"]> {
	const canEdit = await isAllowed(userId, "topic:edit", topic)
	return canEdit && userId ? loadEditorImageRegenerationQuota(userId) : null
}

// where a topic sits in the Home topics, and the section itself, which only an admin sees
async function loadHomeTopicsForUser(
	userId: string | null,
	homeOrder: number | null,
): Promise<Pick<TopicResponse, "homeOrder" | "homeTopics">> {
	const { isAdmin } = userId ? await loadUserAccess(userId) : { isAdmin: false }
	return toHomeTopics(homeOrder, isAdmin)
}

// the attachment rows that a topic page lists
async function loadTopicAttachmentRows(
	topicId: string,
	canViewOwnerDetails: boolean,
): Promise<(Omit<TopicResponse["attachments"][number], "failureMessage"> & { error: string | null })[]> {
	return db
		.select({
			id: attachments.id,
			filename: attachments.filename,
			sourceUrl: attachments.sourceUrl,
			status: attachments.status,
			context: canViewOwnerDetails ? attachments.context : sql<null>`null`,
			error: canViewOwnerDetails ? attachments.error : sql<null>`null`,
		})
		.from(attachments)
		.where(eq(attachments.topicId, topicId))
}

// one page of a topic's published Topic Posts and the user's own drafts, none for a poll reload or a read that asks for
// none
function loadTopicPostsPageUnlessSkipped({
	userId,
	topicId,
	isPoll,
	topicPostsPage,
}: {
	userId: string | null
	topicId: string
	isPoll: boolean
	topicPostsPage: number | null
}): ReturnType<typeof loadTopicPageTopicPosts> | undefined {
	return isPoll || topicPostsPage === null ? undefined : loadTopicPageTopicPosts(userId, topicId, topicPostsPage)
}

// whether the owner's invite list is left for a read of its own, which only the owner's read asks
function areTopicOwnerInvitesDeferred({
	isTopicOwner,
	areInvitesDeferred,
}: {
	isTopicOwner: boolean
	areInvitesDeferred: boolean
}): boolean {
	return isTopicOwner && areInvitesDeferred
}

// whether an editor of the Topic may change its Sources, which are fixed on some kinds of Topic
function canEditTopicSources({ topic, canEdit }: { topic: typeof topics.$inferSelect; canEdit: boolean }): boolean {
	return canEdit && !isFixedTopicSetting(topic, "sources")
}

async function readSkill(topic: Pick<TopicResponse, "id" | "visibility" | "packageSkill">) {
	return topic.packageSkill && topic.visibility === "public"
		? loadPublishedSkill(topic.id, skillPackageKey(topic.packageSkill))
		: null
}
