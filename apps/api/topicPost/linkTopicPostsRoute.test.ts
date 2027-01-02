// a link Topic Post's save, publish, and editor's link card: the url guard, the canonical link, the note's plain
// paragraphs and its limit, the × that returns a draft to written, a written save that writes what it did before, the
// page screen and the card's classification at publish and at a link change, the day's limit on a link change, the
// image set in the background, and who reads the card
import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { SPENT_BUDGET_LINE } from "@carlnotes/contracts/chat"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as socialLimits from "@carlnotes/db/socialLimits"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import * as linkTopicPostImage from "@carlnotes/pipeline/topicPosts/linkTopicPostImage"
import * as linkTopicPostScreen from "@carlnotes/pipeline/topicPosts/linkTopicPostScreen"
import * as linkPreviews from "../chat/linkPreviews"
import * as moderation from "../moderation"
import { toolCallerRateLimitStore, toRateLimitKey } from "../rateLimit"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { linkTopicPostsRoute } from "./linkTopicPostsRoute"
import {
	DRAFT_ROW,
	ESSAY_LINK_PREVIEW,
	LINK_TOPIC_POST_DRAFT_ROW,
	stubTopicPostRoutes,
	toPendingLinkEditRow,
	toPublishedLinkRow,
	toSave,
	toUserApp,
} from "./topicPostsRouteTestFixtures"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// give member-1's rate limit window back once the file's saves are done, so the suite's later route tests keep theirs
afterAll(async () => {
	await toolCallerRateLimitStore.resetKey(toRateLimitKey({ userId: "member-1", clientAddress: null }))
})

// a save of a link draft's title, note, and link at its version
const toLinkSave = (linkUrl: string | null, html = "<p>Worth a read.</p>"): RequestInit =>
	toJsonRequest({ kind: linkUrl ? "link" : "written", linkUrl, title: "An essay", html, version: 3 }, "PUT")

test("a loopback link is refused before anything fetches it, and the draft keeps no link", async () => {
	const { saveSpy } = stubTopicPostRoutes(DRAFT_ROW)
	const response = await toUserApp("member-1").request("/topic-posts/post-1", toLinkSave("http://127.0.0.1/admin"))
	expect(response.status).toBe(422)
	expect(await response.json()).toEqual({ error: "unusable-link" })
	expect(saveSpy).not.toHaveBeenCalled()
})

test("a link is stored in its canonical form, and the note keeps its paragraphs and their text alone", async () => {
	const { saveSpy } = stubTopicPostRoutes(DRAFT_ROW)
	const response = await toUserApp("member-1").request(
		"/topic-posts/post-1",
		toLinkSave("https://Example.com/essay?utm_source=x#top", '<p>Worth <b>a</b> read.</p><img src="/a.webp">'),
	)
	expect(response.status).toBe(200)
	expect(saveSpy.mock.calls[0]?.[0]).toMatchObject({
		linkFields: { kind: "link", linkUrl: "https://example.com/essay" },
		html: "<p>Worth a read.</p>",
		wordCount: 3,
	})
})

// the publish request of the Topic Post the fixtures read
const PUBLISH_REQUEST: RequestInit = { method: "POST" }

test("a long note saves on a draft and on a published Topic Post's edit, and a published edit's long note never publishes", async () => {
	const longNoteHtml = `<p>${"a".repeat(501)}</p>`

	// a draft keeps a long note as a draft keeps a short body
	const { saveSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const draftResponse = await toUserApp("member-1").request(
		"/topic-posts/post-1",
		toLinkSave("https://example.com/essay", longNoteHtml),
	)
	expect(draftResponse.status).toBe(200)
	expect(saveSpy).toHaveBeenCalledTimes(1)

	// a published Topic Post's edit keeps a long note until its publish, which keeps the note within the limit
	mock.restore()
	const publishedLinkEditSpies = stubTopicPostRoutes(toPendingLinkEditRow("https://example.com/essay", longNoteHtml))
	const editedResponse = await toUserApp("member-1").request(
		"/topic-posts/post-1",
		toLinkSave("https://example.com/essay", longNoteHtml),
	)
	expect(editedResponse.status).toBe(200)
	const publishedResponse = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)
	expect(publishedResponse.status).toBe(400)
	expect(publishedLinkEditSpies.publishEditSpy).not.toHaveBeenCalled()
})

test("the × saves the draft as written with no link and keeps its title and note", async () => {
	const { saveSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const response = await toUserApp("member-1").request("/topic-posts/post-1", toLinkSave(null))
	expect(response.status).toBe(200)
	expect(saveSpy.mock.calls[0]?.[0]).toMatchObject({
		linkFields: { kind: "written", linkUrl: null },
		title: "An essay",
		html: "<p>Worth a read.</p>",
	})
})

test("a save that names no kind keeps the stored kind and link, as a written save always did", async () => {
	// a written draft's save writes what it did before the link field
	const { saveSpy } = stubTopicPostRoutes(DRAFT_ROW)
	expect((await toUserApp("member-1").request("/topic-posts/post-1", toSave(320))).status).toBe(200)
	expect(saveSpy.mock.calls[0]?.[0]).toMatchObject({ linkFields: { kind: "written", linkUrl: null }, wordCount: 320 })

	// a link draft's save with no kind keeps its link
	mock.restore()
	const linkDraftSpies = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	expect((await toUserApp("member-1").request("/topic-posts/post-1", toSave(10))).status).toBe(200)
	expect(linkDraftSpies.saveSpy.mock.calls[0]?.[0]).toMatchObject({
		linkFields: { kind: "link", linkUrl: "https://example.com/essay" },
	})
})

test("a published Topic Post never changes its kind", async () => {
	const { saveSpy } = stubTopicPostRoutes(toPublishedLinkRow(10))
	const response = await toUserApp("member-1").request("/topic-posts/post-1", toLinkSave(null))
	expect(response.status).toBe(422)
	expect(saveSpy).not.toHaveBeenCalled()
})

// a read of a Topic Post's link card as one user
const toLinkPreviewRead = (userId: string): Promise<Response> =>
	Promise.resolve(toSignedInApp(linkTopicPostsRoute, userId).request("/topic-posts/post-1/link-preview"))

test("the author reads the saved link's card, and a failed preview reads as the url alone", async () => {
	// the stored card for the saved link
	stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const linkPreview = ESSAY_LINK_PREVIEW
	const loadSpy = spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(linkPreview)
	const response = await toLinkPreviewRead("member-1")
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({ linkPreview })
	expect(loadSpy).toHaveBeenCalledWith("https://example.com/essay")

	// a preview that failed reads as the url alone
	loadSpy.mockResolvedValue(null)
	expect(await (await toLinkPreviewRead("member-1")).json()).toEqual({
		linkPreview: { ...linkPreview, title: null },
	})
})

test("a published Topic Post's editor reads the card of its unpublished edit's link", async () => {
	stubTopicPostRoutes(toPendingLinkEditRow("https://example.com/another-essay"))
	const loadSpy = spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(ESSAY_LINK_PREVIEW)
	expect((await toLinkPreviewRead("member-1")).status).toBe(200)
	expect(loadSpy).toHaveBeenCalledWith("https://example.com/another-essay")
})

test("another user and a Topic Post with no link read no card, and nothing is fetched", async () => {
	// another member of the Topic's team
	stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const loadSpy = spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(null)
	expect((await toLinkPreviewRead("member-2")).status).toBe(404)

	// the author of a written draft
	mock.restore()
	stubTopicPostRoutes(DRAFT_ROW)
	const writtenLoadSpy = spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(null)
	expect((await toLinkPreviewRead("member-1")).status).toBe(404)
	expect(loadSpy).not.toHaveBeenCalled()
	expect(writtenLoadSpy).not.toHaveBeenCalled()
})

// a publish of the Topic Post as its author
const toPublish = (): Promise<Response> =>
	Promise.resolve(toUserApp("member-1").request("/topic-posts/post-1/publish", { method: "POST" }))

test("an unsafe page keeps the draft with Carl can't share this page.", async () => {
	const { publishSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("unsafe")
	const response = await toPublish()
	expect(response.status).toBe(422)
	expect(await response.json()).toEqual({ error: "unsafe-page" })
	expect(screenSpy).toHaveBeenCalledWith({
		userId: "member-1",
		topicId: "topic-1",
		linkUrl: "https://example.com/essay",
	})
	expect(publishSpy).not.toHaveBeenCalled()
})

// the essay's card with a description, which the publish classifies with the title and the note
const DESCRIBED_LINK_PREVIEW = { ...ESSAY_LINK_PREVIEW, description: "On burrs." }

test("a read page publishes with its title, its note, and its card classified, and is reported as a link Topic Post", async () => {
	const { publishSpy, trackEventSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("read")
	const classifySpy = spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)
	spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(DESCRIBED_LINK_PREVIEW)

	// the page's image is set before the publish workflow starts, so it draws no image over it
	const workflowStartSpy = spyOn(temporalClient, "startTopicPostPublishWorkflow").mockResolvedValue()
	const workflowStartCounts: number[] = []
	const setImageSpy = spyOn(linkTopicPostImage, "setLinkTopicPostImage").mockImplementation(async () => {
		workflowStartCounts.push(workflowStartSpy.mock.calls.length)
		return "set"
	})

	// the publish returns, then the image is set with the workflow not yet started
	expect((await toPublish()).status).toBe(200)
	await Bun.sleep(0)
	expect(setImageSpy.mock.calls[0]?.[0]).toMatchObject({
		id: "post-1",
		kind: "link",
		linkUrl: "https://example.com/essay",
	})
	expect(workflowStartCounts).toEqual([0])
	expect(workflowStartSpy).toHaveBeenCalledWith("post-1")

	// the title, the note, and the card's title and description are classified, and the event names the link Topic Post
	// with no url
	expect(classifySpy.mock.calls.at(-1)?.[0].text).toBe("Dialing in\n\nWorth a read.\n\nAn essay\n\nOn burrs.")
	expect(publishSpy).toHaveBeenCalledWith("post-1", LINK_TOPIC_POST_DRAFT_ROW.topicPost.version)
	expect(trackEventSpy.mock.calls.at(-1)?.[2]).toMatchObject({
		objectId: "post-1",
		isOwner: false,
		isLinkTopicPost: true,
	})
	expect(JSON.stringify(trackEventSpy.mock.calls.at(-1)?.[2])).not.toContain("example.com")
})

test("a publish returns before the page's image is set", async () => {
	stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("read")
	spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(ESSAY_LINK_PREVIEW)

	// an image step that never ends holds back the workflow and not the response
	spyOn(linkTopicPostImage, "setLinkTopicPostImage").mockReturnValue(new Promise(() => {}))
	expect((await toPublish()).status).toBe(200)
	expect(temporalClient.startTopicPostPublishWorkflow).not.toHaveBeenCalled()
})

test("an unread page publishes on its card, and a flagged card title keeps the draft", async () => {
	// a page that could not be read, whose card has a title and a description
	const { publishSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("unread")
	spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(DESCRIBED_LINK_PREVIEW)
	spyOn(linkTopicPostImage, "setLinkTopicPostImage").mockResolvedValue("none")

	// a flagged card title is rejected as a flagged text is
	const classifySpy = spyOn(moderation, "toObjectionableCategory").mockResolvedValue("harassment")
	expect((await toPublish()).status).toBe(422)
	expect(classifySpy.mock.calls.at(-1)?.[0].text).toBe("Dialing in\n\nWorth a read.\n\nAn essay\n\nOn burrs.")
	expect(publishSpy).not.toHaveBeenCalled()

	// a clean card publishes
	classifySpy.mockResolvedValue(null)
	expect((await toPublish()).status).toBe(200)
	expect(publishSpy).toHaveBeenCalledTimes(1)
})

test("a page whose check failed keeps the draft with unchecked-page, and a spent budget with the empty mug", async () => {
	// the judgment failed, so nothing is classified or published
	const { publishSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("unchecked")
	const classifySpy = spyOn(moderation, "toObjectionableCategory")
	const uncheckedResponse = await toPublish()
	expect(uncheckedResponse.status).toBe(422)
	expect(await uncheckedResponse.json()).toEqual({ error: "unchecked-page" })

	// the author's budget is spent before the page is checked
	screenSpy.mockResolvedValue("budgetSpent")
	const spentResponse = await toPublish()
	expect(spentResponse.status).toBe(429)
	expect(await spentResponse.json()).toEqual({ error: SPENT_BUDGET_LINE })
	expect(classifySpy).not.toHaveBeenCalled()
	expect(publishSpy).not.toHaveBeenCalled()
})

test("a link Topic Post publishes with no note and no 300 words, and a note over 500 characters keeps the draft", async () => {
	// an empty note publishes
	const emptyNoteRow = {
		...LINK_TOPIC_POST_DRAFT_ROW,
		topicPost: { ...LINK_TOPIC_POST_DRAFT_ROW.topicPost, html: "", wordCount: 0 },
	}
	const { publishSpy } = stubTopicPostRoutes(emptyNoteRow)
	spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("read")
	spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(ESSAY_LINK_PREVIEW)
	spyOn(linkTopicPostImage, "setLinkTopicPostImage").mockResolvedValue("none")
	expect((await toPublish()).status).toBe(200)
	expect(publishSpy).toHaveBeenCalledTimes(1)

	// a note of 501 characters is short of nothing but over its limit
	mock.restore()
	const longNoteRow = {
		...LINK_TOPIC_POST_DRAFT_ROW,
		topicPost: { ...LINK_TOPIC_POST_DRAFT_ROW.topicPost, html: `<p>${"a".repeat(501)}</p>`, wordCount: 1 },
	}
	const longNoteSpies = stubTopicPostRoutes(longNoteRow)
	const response = await toPublish()
	expect(response.status).toBe(400)
	expect(await response.json()).toEqual({ error: "incomplete" })
	expect(longNoteSpies.publishSpy).not.toHaveBeenCalled()
})

test("a published edit's changed link is screened and its card classified at its publish, and its new image and summary follow", async () => {
	// the publish of an edit to another article
	const { publishEditSpy } = stubTopicPostRoutes(toPendingLinkEditRow("https://example.com/another-essay"))
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("read")
	spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(DESCRIBED_LINK_PREVIEW)
	const classifySpy = spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)
	const changedImageSpy = spyOn(linkTopicPostImage, "replaceChangedLinkTopicPostImage").mockResolvedValue()
	const response = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)
	await Bun.sleep(0)

	// the new page is screened, its card's texts are classified, and its image is replaced before the summary
	expect(response.status).toBe(200)
	expect(screenSpy.mock.calls[0]?.[0]).toMatchObject({ linkUrl: "https://example.com/another-essay" })
	expect(classifySpy.mock.calls.at(-1)?.[0].text).toBe("An essay\n\nOn burrs.")
	expect(publishEditSpy).toHaveBeenCalledTimes(1)
	expect(changedImageSpy.mock.calls[0]?.[1]).toBe("https://example.com/another-essay")
	expect(temporalClient.startTopicPostSummaryWorkflow).toHaveBeenCalledWith("post-1")
	expect(temporalClient.startTopicPostPublishWorkflow).not.toHaveBeenCalled()
})

test("a published edit's changed link counts against the day before its page is screened", async () => {
	// the day's limit is reached
	const { publishEditSpy } = stubTopicPostRoutes(toPendingLinkEditRow("https://example.com/another-essay"))
	spyOn(socialLimits, "countSocialWriteToday").mockResolvedValue(false)
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage")
	const response = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)

	// the edit stays unpublished, and nothing is screened
	expect(response.status).toBe(429)
	expect(await response.json()).toEqual({ error: "rate limited" })
	expect(screenSpy).not.toHaveBeenCalled()
	expect(publishEditSpy).not.toHaveBeenCalled()
})

test("a published edit's changed link to a page whose check failed, or on a spent budget, never publishes", async () => {
	const { publishEditSpy } = stubTopicPostRoutes(toPendingLinkEditRow("https://example.com/another-essay"))
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("unchecked")
	const toEditPublish = (): Promise<Response> =>
		Promise.resolve(toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST))

	// the failed check and the spent budget refuse as a draft's publish does
	expect(await (await toEditPublish()).json()).toEqual({ error: "unchecked-page" })
	screenSpy.mockResolvedValue("budgetSpent")
	const spentResponse = await toEditPublish()
	expect(spentResponse.status).toBe(429)
	expect(await spentResponse.json()).toEqual({ error: SPENT_BUDGET_LINE })
	expect(publishEditSpy).not.toHaveBeenCalled()
})

test("a published edit's change to an unsafe page never publishes and keeps the old link", async () => {
	// the publish of an edit to an unsafe page
	const { publishEditSpy } = stubTopicPostRoutes(toPendingLinkEditRow("https://example.com/unsafe"))
	spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("unsafe")
	const response = await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)

	// the edit stays unpublished
	expect(response.status).toBe(422)
	expect(await response.json()).toEqual({ error: "unsafe-page" })
	expect(publishEditSpy).not.toHaveBeenCalled()
})

test("a published Topic Post's note edit screens nothing and counts against no limit, at its save or at its publish", async () => {
	// the save of a note edit
	const { saveSpy, publishEditSpy } = stubTopicPostRoutes(
		toPendingLinkEditRow("https://example.com/essay", "<p>Still worth a read.</p>"),
	)
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage")
	const response = await toUserApp("member-1").request(
		"/topic-posts/post-1",
		toLinkSave("https://example.com/essay", "<p>Still worth a read.</p>"),
	)
	expect(response.status).toBe(200)
	expect(saveSpy).toHaveBeenCalledTimes(1)

	// its publish screens no page and counts against no limit
	const countSpy = spyOn(socialLimits, "countSocialWriteToday")
	expect((await toUserApp("member-1").request("/topic-posts/post-1/publish", PUBLISH_REQUEST)).status).toBe(200)
	expect(publishEditSpy).toHaveBeenCalledTimes(1)
	expect(screenSpy).not.toHaveBeenCalled()
	expect(countSpy).not.toHaveBeenCalled()
})
