// a topic's page read: the head with the page, served to visitors from one copy per topic
import type { TopicPageRead } from "@carlnotes/contracts/pageReads"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { isInspectionAccessRevoked } from "@carlnotes/db/topicViewAccess"
import { readVisitorPage, toVisitorTopicPageKey } from "@carlnotes/db/visitorPageCaches"
import { traceRequestStage } from "@carlnotes/server/monitoringTracing"
import { loadTopicPageHead, toTopicPageHeadFromRows } from "../share/pageHead"
import { loadTopicPageTopicPosts } from "../topicPost/topicPostCards"
import { overlayUncheckedTopicImage } from "../uncheckedImageOverlays"
import { loadTopicWithOwner } from "./accessibleFindings"
import { loadTopicGateResponse } from "./helpers"
import { loadTopicPageWithHeadRows } from "./topics"

// the user, null for a visitor, and the topic
type ReadTopicPageReadOptions = { userId: string | null; topicId: string }

// the zero-based page of the Topic Posts a read holds, and whether an owner's invite list is left for a read of its own
type TopicPagePaginationOptions = { topicPostsPage?: number; areInvitesDeferred?: boolean }

/**
 * Returns a topic's page read, or null if no topic has that id. A visitor's read of a topic they may open is served from
 * the topic's copy, which holds the newest page of scans and the first page of the Topic Posts. A user's read is built
 * for them and never stored.
 */
export async function readTopicPageRead({
	userId,
	topicId,
	topicPostsPage = 0,
	areInvitesDeferred = false,
}: ReadTopicPageReadOptions & TopicPagePaginationOptions): Promise<TopicPageRead | null> {
	if (userId) {
		return buildTopicPageRead({ userId, topicId, topicPostsPage, areInvitesDeferred })
	}
	const cached = await readVisitorPage({
		key: toVisitorTopicPageKey(topicId),
		pageKind: "topic",
		load: () => buildTopicPageRead({ userId: null, topicId, topicPostsPage: 0 }),
		isShared: (topicPageRead) => Boolean(topicPageRead?.topic),
	})

	// the copy holds the first page. a first page that holds every Topic Post is also the last page of a later read
	const topic = cached?.topic
	if (isInspectionTopic(topic) && (await isInspectionAccessRevoked(topic))) {
		return null
	}
	// Serve the cached page only after rechecking access.
	if (!cached || !topic?.topicPosts || topic.topicPostsPage?.page === topicPostsPage) {
		return cached
	}
	if (topic.topicPostsPage?.totalCount === topic.topicPosts.topicPosts.length) {
		return cached
	}

	// a later page reads just its own Topic Posts
	const topicPostCardsPage = await loadTopicPageTopicPosts(null, topicId, topicPostsPage)
	return {
		...cached,
		topic: {
			...topic,
			topicPosts: { ...topic.topicPosts, topicPosts: topicPostCardsPage.topicPosts },
			topicPostsPage: topicPostCardsPage.position,
		},
	}
}

/**
 * Returns the topic page a visitor may open, from the topic's copy, or null for a topic they may not open.
 */
export async function readVisitorTopicPage(
	topicId: string,
	{ topicPostsPage }: Pick<TopicPagePaginationOptions, "topicPostsPage"> = {},
): Promise<TopicResponse | null> {
	return (await readTopicPageRead({ userId: null, topicId, topicPostsPage }))?.topic ?? null
}

// the topic options that a page load takes beside the user and the topic: whether it is a poll reload, and whether its
// reader loads the related topics in a read of their own
type LoadTracedTopicPageOptions = ReadTopicPageReadOptions &
	TopicPagePaginationOptions & { isPoll?: boolean; isRelatedTopicsSeparate?: boolean }

/**
 * Loads a topic's page as the user may see it, traced, with a signed-in editor's unchecked upload in the topic image's
 * place, or null for a topic the user may not open. The load also reads the rows of the page's head if the options ask
 * for them.
 */
export function loadTracedTopicPageWithHeadRows({
	userId,
	topicId,
	isPoll = false,
	isRelatedTopicsSeparate = false,
	isHeadRead = false,
	topicPostsPage = 0,
	areInvitesDeferred = false,
}: LoadTracedTopicPageOptions & { isHeadRead?: boolean }): ReturnType<typeof loadTopicPageWithHeadRows> {
	return traceRequestStage("topic_page.load", async () => {
		const topicPageWithHeadRows = await loadTopicPageWithHeadRows(userId, topicId, {
			isPoll,
			isRelatedTopicsSeparate,
			isHeadRead,
			topicPostsPage,
			areInvitesDeferred,
		})
		if (!topicPageWithHeadRows) {
			return null
		}
		const topicPage = await overlayUncheckedTopicImage(topicPageWithHeadRows.topicPage, userId)
		return { ...topicPageWithHeadRows, topicPage }
	})
}

// build the page with its head from the page's own rows, or for a topic the user may not open its head from the
// topic's preview, with the gate of an invite topic
async function buildTopicPageRead({
	userId,
	topicId,
	topicPostsPage,
	areInvitesDeferred,
}: ReadTopicPageReadOptions & TopicPagePaginationOptions): Promise<TopicPageRead | null> {
	const topicPageWithHeadRows = await loadTracedTopicPageWithHeadRows({
		userId,
		topicId,
		isHeadRead: true,
		topicPostsPage,
		areInvitesDeferred,
	})
	if (topicPageWithHeadRows?.topicHeadRows) {
		const { topicPage, topicHeadRows } = topicPageWithHeadRows
		const isTopicWidgetShown = topicPage.visibility === "public" && !(await isTopicOwnerAdminBlocked(topicId))
		return { head: toTopicPageHeadFromRows(topicHeadRows), topic: topicPage, topicGate: null, isTopicWidgetShown }
	}

	// a topic the user may not open, or no topic
	const topicGate = await loadTopicGateResponse(topicId, userId)
	if (topicGate?.inspectionRecovery) {
		const recoveryTitle = topicGate.topicName ?? "Inspection"
		const recoveryPageHead = {
			title: recoveryTitle,
			cardTitle: recoveryTitle,
			description: "",
			canonicalUrl: null,
			cardUrl: "",
			imageUrl: "",
			feedUrl: null,
			isIndexed: false,
			jsonLd: null,
		}
		return {
			head: recoveryPageHead,
			topic: null,
			topicGate: null,
			inspectionRecovery: topicGate.inspectionRecovery,
			isTopicWidgetShown: false,
		}
	}
	// Never fall through to an old public preview for closed access.
	if (await isInspectionAccessRevoked({ id: topicId, visibility: "private" })) {
		return null
	}
	const head = await loadTopicPageHead(topicId)
	return head
		? {
				head,
				topic: null,
				topicGate: topicGate ? { ...topicGate, gatedVisibility: "invite" } : null,
				isTopicWidgetShown: false,
			}
		: null
}

// read whether the topic's owner is under an admin block, from the request's memoized read of the topic with its owner
// that the page's load already sent
async function isTopicOwnerAdminBlocked(topicId: string): Promise<boolean> {
	const topicWithOwner = await loadTopicWithOwner(topicId)
	return Boolean(topicWithOwner?.owner.adminBlockedAt)
}
