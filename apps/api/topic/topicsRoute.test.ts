// topic route tests: a visitor's hidden topic page responds 403 with the gate for an invite topic alone, and 404 for a
// private or missing one. the related topics read returns the list the page holds, a signed-in page that asks for the
// separate read leaves the list out, and a hidden topic's related topics read responds as its page does. a page read
// holds one page of the Topic Posts and the newest page of scans, whatever flags it sends. an
// unchecked upload on a topic shows on the topic's page to the editor who uploaded it alone, and never in another
// user's poll or the visitors' cached page
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { toTopicImageUrls, toUncheckedTopicImageUrls } from "@carlnotes/contracts/topicImages"
import type { TopicPostCard } from "@carlnotes/contracts/topicPosts"
import type { TopicResponse, TopicScan } from "@carlnotes/contracts/topics"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import { uncheckedImages } from "@carlnotes/db/schema/uncheckedImages"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import { toTestPageHead } from "../pageReadTestFixtures"
import * as pageHead from "../share/pageHead"
import { toSignedInApp } from "../testSession"
import * as topicPostCardsModule from "../topicPost/topicPostCards"
import * as helpers from "./helpers"
import { stubRedisClientWithCentroid } from "./relatednessTestFixtures"
import * as topicPageRead from "./topicPageRead"
import * as topicScansPage from "./topicScansPage"
import { topicsRoute } from "./topicsRoute"
import { isTopicWithOwnerRead, TEAM_MEMBER_ROWS, toTopicWithOwnerRow } from "./topicTestFixtures"

// a visitor's topic page is read from the topic's page read, whose head these tests do not build, through a Redis of
// each test's own
beforeEach(() => {
	spyOn(pageHead, "loadTopicPageHead").mockResolvedValue(toTestPageHead("Coffee"))
	stubRedisClient()
})

// put the spies, the connection pool, and the Redis client back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
	restoreRedisClient()
})

// only an invite topic's gate is shown, and a private topic looks missing
test("a visitor's hidden topic page is a 403 gate for an invite topic and a 404 for a private one", async () => {
	// a visitor's page read that finds nothing visible, and an invite topic's gate
	spyOn(topicPageRead, "readVisitorTopicPage").mockResolvedValue(null)
	const loadTopicGateResponseSpy = spyOn(helpers, "loadTopicGateResponse").mockResolvedValue({
		error: "forbidden",
		gatedVisibility: "invite",
		topicName: "Coffee",
	})

	// an invite topic's gate names the topic
	const inviteResponse = await topicsRoute.request("/topics/t1")
	expect(inviteResponse.status).toBe(403)
	expect(await inviteResponse.json()).toEqual({ error: "forbidden", gatedVisibility: "invite", topicName: "Coffee" })

	// a private topic has no gate, like a missing one, and reads as missing
	loadTopicGateResponseSpy.mockResolvedValue(null)
	const privateResponse = await topicsRoute.request("/topics/t1")
	expect(privateResponse.status).toBe(404)
	expect(await privateResponse.json()).toEqual({ error: "not found" })
})

// a topic owned by owner-1 with the fields its page reads, public unless a test names another visibility, with any
// other field a test names
function toPageTopicRow(
	visibility: "public" | "private" | "invite" = "public",
	topicFields: Record<string, unknown> = {},
): unknown[] {
	return toTableRow(topics, {
		id: "topic-1",
		ownerId: "owner-1",
		name: "Agents",
		prompt: "agents",
		// the schedule and the limits
		frequency: "daily",
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "monday",
		visibility,
		tags: [],
		maxTopicFindings: 10,
		subscriberCount: 3,
		createdAt: new Date("2026-10-01T00:00:00Z"),
		updatedAt: new Date("2026-10-01T00:00:00Z"),
		...topicFields,
	})
}

// the read of a page's related topic ids, in either ranking
function isRelatedTopicsRead(sentQuery: SentQuery): boolean {
	return sentQuery.text.includes('from "topic_vectors"')
}

// the page's related topics field of a response
async function readRelatedTopics(response: Response): Promise<unknown> {
	return ((await response.json()) as { relatedTopics: unknown }).relatedTopics
}

// the related topics load apart from a signed-in page, and stay on a visitor's
test("the related topics read returns the page's list, which a signed-in page leaves out on request", async () => {
	// public topic-1, a free user, and topic-2 ranked as its one related topic
	stubRedisClientWithCentroid()
	const sentQueries = stubConnectionPool(({ text }) => {
		// the public ranking, and no ranking of the user's own. each names the page's topic, so they are matched first
		if (text.startsWith('with "related_topic_candidates"')) {
			return [["topic-2", 0.2]]
		}
		if (text.includes('from "topic_vectors"')) {
			return []
		}

		// the page's topic with its owner, and each user's access row
		if (isTopicWithOwnerRead(text)) {
			return [toTopicWithOwnerRow(toPageTopicRow(), "owner-1")]
		}
		if (text.includes('"budget_override_cents" from "users"')) {
			return [FREE_USER_ACCESS_ROW]
		}

		// the ranked topic as it stands now
		return text.includes('from "topics" where ("topics"."id" in (')
			? [["topic-2", "Espresso", "owner-2", "public", null]]
			: []
	})
	const signedInApp = toSignedInApp(topicsRoute, "user-1")

	// a page with no flag holds the list, and the related topics read returns the same list
	const pageRelatedTopics = await readRelatedTopics(await signedInApp.request("/topics/topic-1"))
	expect(pageRelatedTopics).toEqual([{ id: "topic-2", name: "Espresso", latestPodcastEpisode: null }])
	const relatedTopicsResponse = await signedInApp.request("/topics/topic-1/related-topics")
	expect(relatedTopicsResponse.status).toBe(200)
	expect(await relatedTopicsResponse.json()).toEqual({ relatedTopics: pageRelatedTopics })

	// a signed-in page with the flag sends no related read and holds an empty list
	const queryCountBeforeFlag = sentQueries.length
	const flaggedPageResponse = await signedInApp.request("/topics/topic-1?related=separate")
	expect(flaggedPageResponse.status).toBe(200)
	expect(await readRelatedTopics(flaggedPageResponse)).toEqual([])
	expect(sentQueries.slice(queryCountBeforeFlag).filter(isRelatedTopicsRead)).toHaveLength(0)

	// a visitor's page holds the list with or without the flag
	expect(await readRelatedTopics(await topicsRoute.request("/topics/topic-1?related=separate"))).toEqual(
		pageRelatedTopics,
	)
})

// every topic page read holds one page of the Topic Posts, the first unless it names another, and never the whole list
test("a topic page read holds one page of its Topic Posts whether or not it asks for pages", async () => {
	// a visitor's copy of a topic page whose first page holds six of its eight Topic Posts
	const topicPostCards = Array.from({ length: 8 }, (_, i) => ({ id: `post-${i}` }) as TopicPostCard)
	spyOn(visitorPageCaches, "readVisitorPage").mockResolvedValue({
		head: toTestPageHead("Coffee"),
		topic: {
			id: "topic-1",
			topicPosts: { topicPosts: topicPostCards.slice(0, 6), canPublish: false },
			topicPostsPage: { page: 0, totalCount: 8 },
		} as TopicResponse,
		topicGate: null,
	})
	const loadTopicPageTopicPostsSpy = spyOn(topicPostCardsModule, "loadTopicPageTopicPosts").mockResolvedValue({
		topicPosts: topicPostCards.slice(6),
		position: { page: 1, totalCount: 8 },
	})

	// a read that names no page holds the copy's first page and where it sits, with no read of every post
	const firstTopicPage = (await (await topicsRoute.request("/topics/topic-1")).json()) as TopicResponse
	expect(firstTopicPage.topicPosts?.topicPosts).toHaveLength(6)
	expect(firstTopicPage.topicPostsPage).toEqual({ page: 0, totalCount: 8 })
	expect(loadTopicPageTopicPostsSpy).not.toHaveBeenCalled()

	// a read that names a later page reads just that page
	const laterTopicPage = (await (await topicsRoute.request("/topics/topic-1?topicPostsPage=1")).json()) as TopicResponse
	expect(laterTopicPage.topicPosts?.topicPosts.map(({ id }) => id)).toEqual(["post-6", "post-7"])
	expect(laterTopicPage.topicPostsPage).toEqual({ page: 1, totalCount: 8 })
	expect(loadTopicPageTopicPostsSpy.mock.calls[0]?.[2]).toBe(1)
})

// a visitor's copy holds the newest page of scans, and a read without the newest-scans flag gets that page too
test("a visitor's read without the newest-scans flag holds the copy's newest page of scans alone", async () => {
	// a history of 51 scans, whose newest 50 the copy holds
	const toScan = (id: string): TopicScan => ({ id }) as TopicScan
	const history = Array.from({ length: 51 }, (_, i) => toScan(String(i)))
	spyOn(visitorPageCaches, "readVisitorPage").mockResolvedValue({
		head: toTestPageHead("Coffee"),
		topic: { id: "topic-1", scans: history.slice(0, 50), scansPage: { page: 0, totalCount: 51 } } as TopicResponse,
		topicGate: null,
	})
	const loadTopicScansPageSpy = spyOn(topicScansPage, "loadTopicScansPage")

	// a read with no flag, and one with it, each hold the copy's page and the count, with no scan read
	for (const topicPagePath of ["/topics/topic-1", "/topics/topic-1?scans=newest"]) {
		const topicPage = (await (await topicsRoute.request(topicPagePath)).json()) as TopicResponse
		expect(topicPage.scans).toEqual(history.slice(0, 50))
		expect(topicPage.scansPage).toEqual({ page: 0, totalCount: 51 })
	}
	expect(loadTopicScansPageSpy).not.toHaveBeenCalled()
})

// a topic the reader may not see gets the same response from its related topics read as from its page
test("a hidden topic's related topics read is the page's 403 gate or 404", async () => {
	// a private topic of someone else's, which a stranger may not see
	stubRedisClient()
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return [toPageTopicRow("private")]
		}
		return text.includes('from "users"') ? [FREE_USER_ACCESS_ROW] : []
	})

	// the gate that the hidden topic's reads respond with, and a signed-in stranger
	const topicGate = { error: "forbidden", gatedVisibility: "invite", topicName: "Coffee" } as const
	const loadTopicGateResponseSpy = spyOn(helpers, "loadTopicGateResponse").mockResolvedValue(topicGate)
	const strangerApp = toSignedInApp(topicsRoute, "stranger-1")

	// the gate of an invite topic from both reads
	for (const path of ["/topics/topic-1", "/topics/topic-1/related-topics"]) {
		const gatedResponse = await strangerApp.request(path)
		expect(gatedResponse.status).toBe(403)
		expect(await gatedResponse.json()).toEqual(topicGate)
	}

	// a private topic has no gate, and reads as missing from both
	loadTopicGateResponseSpy.mockResolvedValue(null)
	for (const path of ["/topics/topic-1", "/topics/topic-1/related-topics"]) {
		const missingResponse = await strangerApp.request(path)
		expect(missingResponse.status).toBe(404)
		expect(await missingResponse.json()).toEqual({ error: "not found" })
	}

	// neither read ranked a related topic
	expect(sentQueries.filter(isRelatedTopicsRead)).toHaveLength(0)
})

// the hash of topic-1's published image, and of member-1's unchecked upload over it
const PUBLISHED_IMAGE_HASH = "published-hash"
const UNCHECKED_IMAGE_HASH = "unchecked-hash"

// stub the connection pool to return public topic-1 with the given published image, owned by owner-1 on team-1,
// every user as a free user, the team's members, and member-1's unchecked upload unless the test names none. return
// each query sent
function stubTopicImages(
	publishedImageHash: string,
	uncheckedImageHash: string | null = UNCHECKED_IMAGE_HASH,
): SentQuery[] {
	stubRedisClientWithCentroid()
	const topicRow = toPageTopicRow("public", { teamId: "team-1", imageHash: publishedImageHash })
	const uncheckedImageRow = toTableRow(uncheckedImages, {
		subjectKind: "topicImage",
		subjectId: "topic-1",
		uploaderUserId: "member-1",
		imageHash: uncheckedImageHash,
	})
	return stubConnectionPool(({ text, values }) => {
		// the unchecked image, which the read of the user who uploaded it finds
		if (text.includes('from "unchecked_images"')) {
			return uncheckedImageHash && values.includes("member-1") ? [uncheckedImageRow] : []
		}

		// the page's topic with its owner, and each user's access row
		if (isTopicWithOwnerRead(text)) {
			return [toTopicWithOwnerRow(topicRow, "owner-1")]
		}
		if (text.includes('"budget_override_cents" from "users"')) {
			return [FREE_USER_ACCESS_ROW]
		}

		// the owning team's members among the users the edit check names
		return text.startsWith('select "user_id", "role" from "team_members"')
			? TEAM_MEMBER_ROWS.filter(([userId]) => values.includes(userId))
			: []
	})
}

// the image fields of topic-1's page as the given user reads it, or as a visitor for null, on a page load or a poll
async function readTopicImageFields(
	userId: string | null,
	path = "/topics/topic-1?related=separate",
): Promise<{ response: Response; image: unknown; isImageUnchecked: unknown; imageOrigin: unknown }> {
	const app = userId ? toSignedInApp(topicsRoute, userId) : topicsRoute
	const response = await app.request(path)
	const { image, isImageUnchecked, imageOrigin } = (await response.clone().json()) as Record<string, unknown>
	return { response, image, isImageUnchecked, imageOrigin }
}

// an unchecked upload on a public topic shows on the topic's page to the editor who uploaded it, and to nobody else
test("an unchecked topic image shows on the topic's page to its uploader alone", async () => {
	const sentQueries = stubTopicImages(PUBLISHED_IMAGE_HASH)
	const uncheckedImage = toUncheckedTopicImageUrls(toTopicImageUrls("topic-1", UNCHECKED_IMAGE_HASH))
	const publishedImage = toTopicImageUrls("topic-1", PUBLISHED_IMAGE_HASH)

	// the uploader reads the unchecked upload with its flag, in a response that names no shared cache
	const uploaderPage = await readTopicImageFields("member-1")
	expect(uploaderPage.response.status).toBe(200)
	expect(uploaderPage).toMatchObject({ image: uncheckedImage, isImageUnchecked: true, imageOrigin: "uploaded" })
	expect(uploaderPage.response.headers.get("cdn-cache-control")).toBeNull()
	expect(uploaderPage.response.headers.get("cache-tag")).toBeNull()

	// a second editor, a user who may not edit, and a visitor each read the published image with no flag
	for (const userId of ["owner-1", "stranger-1", null]) {
		const page = await readTopicImageFields(userId)
		expect(page.response.status).toBe(200)
		expect(page.image).toEqual(publishedImage)
		expect(page.isImageUnchecked).toBeUndefined()
	}

	// only the two editors' reads looked for an unchecked image
	const uncheckedImageReads = sentQueries.filter(({ text }) => text.includes('from "unchecked_images"'))
	expect(uncheckedImageReads.map(({ values }) => values[2])).toEqual(["member-1", "owner-1"])
})

test("the initial page keeps private attachment text out of shared and browser caches", async () => {
	// the page cache middleware must preserve the route's no-store header
	spyOn(topicPageRead, "readTopicPageRead").mockResolvedValue({
		head: toTestPageHead("Coffee"),
		topic: { id: "topic-1", visibility: "public", attachments: [{ context: "owner extract" }] } as TopicResponse,
		topicGate: null,
		isTopicWidgetShown: false,
	})
	const response = await toSignedInApp(topicsRoute, "owner-1").request("/topics/topic-1/page")
	expect(response.status).toBe(200)
	expect(response.headers.get("cache-control")).toBe("private, no-store")
	expect(response.headers.get("cdn-cache-control")).toBeNull()
})

test("an owner poll returns attachment context without allowing Redis or browser storage", async () => {
	// two polls must both reach the protected read, even for an empty extract
	const topicPollCache = stubRedisClient()
	const attachmentContextMarker = crypto.randomUUID()
	const loadTopicPageSpy = spyOn(topicPageRead, "loadTracedTopicPageWithHeadRows")
	const topicOwnerApp = toSignedInApp(topicsRoute, "owner-1")
	for (const attachmentContext of ["", attachmentContextMarker]) {
		loadTopicPageSpy.mockResolvedValue({
			topicPage: { id: "topic-1", attachments: [{ context: attachmentContext }] } as TopicResponse,
			topicHeadRows: null,
		})
		const topicPollResponse = await topicOwnerApp.request("/topics/topic-1?poll=1")
		const ownerTopicPage = (await topicPollResponse.json()) as TopicResponse
		// the owner gets the text even though neither cache can keep it
		expect(ownerTopicPage.attachments[0]?.context === attachmentContext).toBe(true)
		expect(topicPollResponse.headers.get("cache-control")).toBe("private, no-store")
		expect(topicPollResponse.headers.get("cdn-cache-control")).toBeNull()
		expect(topicPollCache.size).toBe(0)
	}
	expect(loadTopicPageSpy).toHaveBeenCalledTimes(2)
})

// a poll's cached page is its own user's, and the visitors' cached page is read with no unchecked image
test("an unchecked topic image never reaches another user's poll or the visitors' cached page", async () => {
	const sentQueries = stubTopicImages(PUBLISHED_IMAGE_HASH)
	const uncheckedImage = toUncheckedTopicImageUrls(toTopicImageUrls("topic-1", UNCHECKED_IMAGE_HASH))
	const uncheckedImageFields = { image: uncheckedImage, isImageUnchecked: true }
	const publishedImage = toTopicImageUrls("topic-1", PUBLISHED_IMAGE_HASH)
	const pollPath = "/topics/topic-1?poll=1"

	// the uploader's poll caches the unchecked upload for the uploader, who reads it again from the cache with no query
	expect(await readTopicImageFields("member-1", pollPath)).toMatchObject(uncheckedImageFields)
	const queryCountAfterFirstPoll = sentQueries.length
	expect(await readTopicImageFields("member-1", pollPath)).toMatchObject(uncheckedImageFields)
	expect(sentQueries).toHaveLength(queryCountAfterFirstPoll)

	// a second editor's poll, a visitor's poll, and the visitors' cached page all read the published image
	const laterReads = [
		await readTopicImageFields("owner-1", pollPath),
		await readTopicImageFields(null, pollPath),
		await readTopicImageFields(null, "/topics/topic-1"),
		await readTopicImageFields(null, "/topics/topic-1"),
	]
	for (const laterRead of laterReads) {
		expect(laterRead.image).toEqual(publishedImage)
		expect(laterRead.isImageUnchecked).toBeUndefined()
	}
})

// once an unchecked upload is published it is the topic's image, read at its plain urls like any published image
test("an unchecked upload that was published reads at its plain urls with no flag, for its uploader too", async () => {
	stubTopicImages(UNCHECKED_IMAGE_HASH, null)

	// the uploader and a visitor read the same image, at urls with no unchecked mark
	for (const userId of ["member-1", null]) {
		const page = await readTopicImageFields(userId)
		expect(page.image).toEqual(toTopicImageUrls("topic-1", UNCHECKED_IMAGE_HASH))
		expect(JSON.stringify(page.image)).not.toContain("unchecked=1")
		expect(page.isImageUnchecked).toBeUndefined()
	}
})
