// the Topic Post route tests' fixtures: a draft and its published copy, the reads and writes a route stands in for, and
// a signed-in user's request and save
import { spyOn } from "bun:test"
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import { toTopicPostBodyImagePath } from "@carlnotes/contracts/topicPostBodyImages"
import { ADMIN_USER_ACCESS_ROW, FREE_USER_ACCESS_ROW, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import * as socialLimits from "@carlnotes/db/socialLimits"
import * as dashboards from "@carlnotes/pipeline/dashboardRebuild"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import * as analytics from "@carlnotes/server/analytics"
import * as edgePurge from "@carlnotes/server/edgePurge"
import * as edgeCache from "../edgeCache"
import * as moderation from "../moderation"
import { toJsonRequest, toSignedInApp } from "../testSession"
import * as homeOrder from "../topic/homeOrder"
import * as topicPostResponse from "./topicPostResponse"
import type { AuthoredTopicPostRow } from "./topicPosts"
import * as topicPosts from "./topicPosts"
import { topicPostsRoute } from "./topicPostsRoute"
import * as topicPostWrites from "./topicPostWrites"

// a body of a given count of words, as the editor saves it
export const toBodyHtml = (wordCount: number): string =>
	`<p>${Array.from({ length: wordCount }, () => "word").join(" ")}</p>`

// a draft by member-1 on owner-1's public Topic
export const DRAFT_ROW: AuthoredTopicPostRow = {
	topicPost: {
		id: "post-1",
		topicId: "topic-1",
		authorUserId: "member-1",
		title: "Dialing in",
		kind: "written",
		linkUrl: null,
		linkWordCount: null,
		// a body past the 300 words, at its third version
		html: toBodyHtml(320),
		wordCount: 320,
		version: 3,
		publishedAt: null,
		pendingEdit: null,
		editedAt: null,
		summary: null,
		cost: "0",
		imageHash: null,
		imageOrigin: null,
		imagePrompt: null,
		imageUpdatedAt: null,
		homeOrder: null,
		profileOrder: null,
		viewerCount: 0,
		linkClickCount: 0,
		createdAt: new Date("2026-11-09T12:00:00Z"),
		updatedAt: new Date("2026-11-09T12:00:00Z"),
	},
	topic: {
		id: "topic-1",
		ownerId: "owner-1",
		visibility: "public",
		inspectionKind: null,
		teamId: "team-1",
		name: "Home espresso",
		imageHash: null,
	},
	author: { userId: "member-1", username: "member-1", avatarSource: "generated", avatarKey: null, image: null },
	topicCounts: { viewerCount: 0, subscriberCount: 0 },
}

// the same post published a given count of minutes ago
export const toPublishedRow = (minutesAgo: number): AuthoredTopicPostRow => ({
	...DRAFT_ROW,
	topicPost: { ...DRAFT_ROW.topicPost, publishedAt: new Date(Date.now() - minutesAgo * 60_000) },
})

// a Topic Post published ten minutes ago with an unpublished edit of its title and body
export const toPendingEditRow = (html: string, title = "Dialing in"): AuthoredTopicPostRow =>
	toPendingEditOf(toPublishedRow(10), { title, html, linkUrl: null })

// the draft as a link Topic Post that shares an article, with a one-line note
export const LINK_TOPIC_POST_DRAFT_ROW: AuthoredTopicPostRow = {
	...DRAFT_ROW,
	topicPost: {
		...DRAFT_ROW.topicPost,
		kind: "link",
		linkUrl: "https://example.com/essay",
		html: "<p>Worth a read.</p>",
		wordCount: 3,
	},
}

// the link Topic Post published a given count of minutes ago
export const toPublishedLinkRow = (minutesAgo: number): AuthoredTopicPostRow => ({
	...LINK_TOPIC_POST_DRAFT_ROW,
	topicPost: { ...LINK_TOPIC_POST_DRAFT_ROW.topicPost, publishedAt: new Date(Date.now() - minutesAgo * 60_000) },
})

// a link Topic Post published ten minutes ago with an unpublished edit of its link and note
export const toPendingLinkEditRow = (linkUrl: string, html = "<p>Worth a read.</p>"): AuthoredTopicPostRow =>
	toPendingEditOf(toPublishedLinkRow(10), { title: LINK_TOPIC_POST_DRAFT_ROW.topicPost.title, html, linkUrl })

// a published Topic Post with an unpublished edit of its title, its body, and its link, whose words are counted by
// spaces
function toPendingEditOf(
	publishedRow: AuthoredTopicPostRow,
	{ title, html, linkUrl }: { title: string; html: string; linkUrl: string | null },
): AuthoredTopicPostRow {
	const pendingEdit = { title, html, wordCount: html.split(" ").length, linkUrl }
	return { ...publishedRow, topicPost: { ...publishedRow.topicPost, pendingEdit } }
}

// the stored link card of the link Topic Post's article: its title alone, with no description and no image
export const ESSAY_LINK_PREVIEW: ChatLinkPreview = {
	url: "https://example.com/essay",
	title: "An essay",
	description: null,
	imagePath: null,
	faviconPath: null,
	youtubeVideoId: null,
}

// stand in for the reads and writes around a route: the post's row, the team's memberships, each user's access row,
// the day's limit, the classification, and the events
export function stubTopicPostRoutes(topicPostRow: AuthoredTopicPostRow | null): {
	saveSpy: ReturnType<typeof spyOn>
	publishSpy: ReturnType<typeof spyOn>
	publishEditSpy: ReturnType<typeof spyOn>
	deleteSpy: ReturnType<typeof spyOn>
	// the caches a published post's delete clears
	clearHomeSpy: ReturnType<typeof spyOn>
	purgeProfileSpy: ReturnType<typeof spyOn>
	deleteRedisKeysSpy: ReturnType<typeof spyOn>
	purgeTagSpy: ReturnType<typeof spyOn>
	trackEventSpy: ReturnType<typeof spyOn>
} {
	// member-1, member-2, and the owner are on the Topic's team, and admin-1 is an admin
	stubConnectionPool(({ text, values }) => {
		if (text.includes('from "team_members"')) {
			const ownerMembership = ["owner-1", "leader"]
			const memberId = values.find((value) => value === "member-1" || value === "member-2")
			return memberId ? [[memberId, "member"], ownerMembership] : [ownerMembership]
		}
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [FREE_USER_ACCESS_ROW]
	})

	// the Topic Post's read with its unpublished edit, its page, the day's limit, and a clean classification
	spyOn(topicPosts, "loadTopicPostRow").mockResolvedValue(topicPostRow)
	spyOn(topicPosts, "loadTopicPostPendingEdit").mockResolvedValue(topicPostRow?.topicPost.pendingEdit ?? null)
	spyOn(topicPostResponse, "toTopicPostResponse").mockImplementation(
		async (_userId, readRow) => ({ id: readRow.topicPost.id }) as never,
	)
	spyOn(socialLimits, "countSocialWriteToday").mockResolvedValue(true)
	spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)

	// keep dashboard rebuilds and the publishing workflows local to this test
	spyOn(dashboards, "rebuildTopicDashboardsAfterPublication").mockResolvedValue(undefined)
	spyOn(dashboards, "rebuildTopicDashboardsById").mockResolvedValue(undefined)
	spyOn(temporalClient, "startTopicPostPublishWorkflow").mockResolvedValue()
	spyOn(temporalClient, "startTopicPostSummaryWorkflow").mockResolvedValue()
	return {
		saveSpy: spyOn(topicPostWrites, "saveTopicPost").mockResolvedValue({
			status: "saved",
			version: 4,
			droppedImageIds: [],
		}),
		publishSpy: spyOn(topicPostWrites, "publishTopicPost").mockResolvedValue(true),
		publishEditSpy: spyOn(topicPostWrites, "publishTopicPostEdit").mockResolvedValue([]),
		deleteSpy: spyOn(topicPostWrites, "deleteTopicPost").mockResolvedValue(),
		// the caches a published post's delete clears
		clearHomeSpy: spyOn(homeOrder, "clearHomeCaches").mockResolvedValue(),
		purgeProfileSpy: spyOn(edgeCache, "clearProfilePage").mockResolvedValue(undefined),
		deleteRedisKeysSpy: spyOn(redis, "deleteRedisKeys").mockResolvedValue(0),
		purgeTagSpy: spyOn(edgePurge, "purgeEdgeCacheTagAfterDeletion").mockResolvedValue(),
		trackEventSpy: spyOn(analytics, "trackEvent").mockImplementation(() => {}),
	}
}

// a request as one user
export const toUserApp = (userId: string): ReturnType<typeof toSignedInApp> => toSignedInApp(topicPostsRoute, userId)

// a save of a title and a body at a version
export const toSave = (wordCount: number, version = 3): RequestInit =>
	toJsonRequest({ title: "Dialing in", html: toBodyHtml(wordCount), version }, "PUT")

// a draft with a uuid, whose body shows the given images by their ids, as the sanitizer writes them
export function toImageDraftRow(topicPostId: string, imageIds: string[]): AuthoredTopicPostRow {
	const imagesHtml = imageIds
		.map((imageId) => `<img src="${toTopicPostBodyImagePath({ topicPostId, imageId })}" width="4" height="3" />`)
		.join("")
	return { ...DRAFT_ROW, topicPost: { ...DRAFT_ROW.topicPost, id: topicPostId, html: `<p>one</p>${imagesHtml}` } }
}
