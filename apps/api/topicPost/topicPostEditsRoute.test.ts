// the edits of a published Topic Post: saved beside what its readers see at any time, then published by its author,
// counted toward no daily limit, and classified only for the text the edit adds
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toTopicPostBodyImagePath } from "@carlnotes/contracts/topicPostBodyImages"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as socialLimits from "@carlnotes/db/socialLimits"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import * as moderation from "../moderation"
import {
	stubTopicPostRoutes,
	toBodyHtml,
	toPendingEditRow,
	toPublishedRow,
	toSave,
	toUserApp,
} from "./topicPostsRouteTestFixtures"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the publish request of the Topic Post the fixtures read
const PUBLISH_REQUEST: RequestInit = { method: "POST" }

test("a published Topic Post's save keeps its edit for its author, unclassified, at any time and at any length", async () => {
	// a save ten minutes after publishing, short of the words a publish needs
	const { saveSpy, trackEventSpy, deleteRedisKeysSpy } = stubTopicPostRoutes(toPublishedRow(10))
	const classifySpy = spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)
	const editedResponse = await toUserApp("member-1").request("/topic-posts/post-1", toSave(12))

	// the edit is saved with no classification, no summary, no edit event, and no cleared visitor page
	expect(editedResponse.status).toBe(200)
	expect(saveSpy).toHaveBeenCalledTimes(1)
	expect(classifySpy).not.toHaveBeenCalled()
	expect(temporalClient.startTopicPostSummaryWorkflow).not.toHaveBeenCalled()
	expect(trackEventSpy).not.toHaveBeenCalled()
	expect(deleteRedisKeysSpy).not.toHaveBeenCalled()

	// an author edits a published Topic Post a month later too
	stubTopicPostRoutes(toPublishedRow(30 * 24 * 60))
	expect((await toUserApp("member-1").request("/topic-posts/post-1", toSave(320))).status).toBe(200)
})

test("a published edit's publish writes the edit, reports it, and rewrites the summary", async () => {
	// the author is at the day's limit, and the edit adds a paragraph
	const { publishEditSpy, trackEventSpy } = stubTopicPostRoutes(toPendingEditRow(`${toBodyHtml(320)}<p>More</p>`))
	const countSpy = spyOn(socialLimits, "countSocialWriteToday").mockResolvedValue(false)
	const publishedResponse = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)

	// the edit is published, reported, and summarized again, counted toward no daily limit
	expect(publishedResponse.status).toBe(200)
	expect(publishEditSpy).toHaveBeenCalledTimes(1)
	expect(trackEventSpy.mock.calls.at(-1)?.[0]).toBe("social_topic_post_edit")
	expect(temporalClient.startTopicPostSummaryWorkflow).toHaveBeenCalledWith("post-1")
	expect(countSpy).not.toHaveBeenCalled()
})

test("a published edit's publish keeps the words a Topic Post needs and refuses a flagged text", async () => {
	// an edit short of the words stays unpublished
	const { publishEditSpy } = stubTopicPostRoutes(toPendingEditRow(toBodyHtml(299)))
	const shortResponse = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)
	expect(shortResponse.status).toBe(400)

	// a flagged edit stays unpublished
	stubTopicPostRoutes(toPendingEditRow(`${toBodyHtml(320)}<p>Something flagged</p>`))
	spyOn(moderation, "toObjectionableCategory").mockResolvedValue("harassment")
	const flaggedResponse = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)
	expect(flaggedResponse.status).toBe(422)
	expect(publishEditSpy).not.toHaveBeenCalled()
})

test("a published edit's publish classifies its new paragraphs and alt texts alone, and a newer save is a conflict", async () => {
	// a published Topic Post with a uuid, whose edit adds a paragraph and an image with alt text
	const topicPostId = crypto.randomUUID()
	const imagePath = toTopicPostBodyImagePath({ topicPostId, imageId: crypto.randomUUID() })
	const imageHtml = `<p><img src="${imagePath}" alt="A latte &amp; a cup" width="4" height="3" /></p>`
	const pendingEditRow = toPendingEditRow(`${toBodyHtml(320)}<p>A new thought</p>${imageHtml}`)
	const { publishEditSpy } = stubTopicPostRoutes({
		...pendingEditRow,
		topicPost: { ...pendingEditRow.topicPost, id: topicPostId },
	})
	const classifySpy = spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)

	// the classification reads the added texts alone
	const publishedResponse = await toUserApp("member-1").request(`/topic-posts/${topicPostId}/publish`, PUBLISH_REQUEST)
	expect(publishedResponse.status).toBe(200)
	expect(classifySpy.mock.calls[0]?.[0].text).toBe("A new thought\n\nA latte & a cup")

	// an edit saved again since the check is a conflict
	publishEditSpy.mockResolvedValue(null)
	const staleResponse = await toUserApp("member-1").request(`/topic-posts/${topicPostId}/publish`, PUBLISH_REQUEST)
	expect(staleResponse.status).toBe(409)
})

test("a published edit of the formatting alone is neither classified nor summarized again", async () => {
	// the stored words in a heading in place of a paragraph
	const headingHtml = toBodyHtml(320).replace("<p>", "<h2>").replace("</p>", "</h2>")
	const { publishEditSpy } = stubTopicPostRoutes(toPendingEditRow(headingHtml))
	const classifySpy = spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)
	const publishedResponse = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)

	// the edit is published with no classification and no summary rewrite
	expect(publishedResponse.status).toBe(200)
	expect(publishEditSpy).toHaveBeenCalledTimes(1)
	expect(classifySpy).not.toHaveBeenCalled()
	expect(temporalClient.startTopicPostSummaryWorkflow).not.toHaveBeenCalled()
})

test("a published Topic Post with no edit publishes nothing and returns as it reads", async () => {
	// a publish of a Topic Post with nothing unpublished writes nothing
	const { publishSpy, publishEditSpy } = stubTopicPostRoutes(toPublishedRow(10))
	const publishedResponse = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)
	expect(publishedResponse.status).toBe(200)
	expect(publishSpy).not.toHaveBeenCalled()
	expect(publishEditSpy).not.toHaveBeenCalled()
})
