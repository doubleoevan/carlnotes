// link Topic Post page screen tests: a safe and an unsafe page, a Resource already marked unsafe, stored text, a fetch
// that times out, a spent budget, and a failed judgment
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as litellm from "@carlnotes/models/litellm"
import * as userPaidCalls from "@carlnotes/models/userPaidCalls"
import * as attach from "../attach"
import * as storeResources from "../ingest/storeResources"
import * as ingestUrl from "../ingest/url"
import * as resourceScoring from "../review/resourceScoring"
import * as scrape from "../scrape"
import { screenLinkTopicPostPage } from "./linkTopicPostScreen"

// put back the module mocks after each test
afterEach(() => {
	mock.restore()
})

// the screen of one author's link to an essay on one Topic
const SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS = {
	userId: "author-1",
	topicId: "topic-1",
	linkUrl: "https://example.com/essay",
}

// the essay's page as a fetch returns it
const FETCH_CONTENT_RESULT = {
	text: "An essay about grinder burrs.",
	cost: 0.001,
	etag: null,
	lastModified: null,
	title: "An essay",
	faviconUrl: null,
}

// what the stand-ins hold: the stored Resource's id and unsafe mark, its stored text, and the judgment
type StubLinkTopicPostScreenOptions = {
	storedResource?: [string, boolean] | null
	storedMarkdown?: string | null
	isUnsafe?: boolean
}

// the spies a test checks
type LinkTopicPostScreenSpies = {
	fetchSpy: ReturnType<typeof spyOn>
	insertSpy: ReturnType<typeof spyOn>
	storeSpy: ReturnType<typeof spyOn>
	judgeSpy: ReturnType<typeof spyOn>
	paidCallSpy: ReturnType<typeof spyOn<typeof userPaidCalls, "runUserPaidCall">>
}

// stand in for the stored Resource, the stored text, the fetch, the Topic's context, the key, and the judgment
function stubLinkTopicPostScreen({
	storedResource = null,
	storedMarkdown = null,
	isUnsafe = false,
}: StubLinkTopicPostScreenOptions = {}): LinkTopicPostScreenSpies {
	// the stored Resource with its stored text, or none
	const storedPage = storedResource
		? { resourceId: storedResource[0], isUnsafe: storedResource[1], markdown: storedMarkdown }
		: null
	spyOn(ingestUrl, "loadStoredPage").mockResolvedValue(storedPage)
	spyOn(attach, "buildTopicScanContext").mockResolvedValue({ name: "Home espresso", context: "Grinders" })
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("author-key")
	return {
		fetchSpy: spyOn(scrape, "fetchContent").mockResolvedValue(FETCH_CONTENT_RESULT),
		insertSpy: spyOn(storeResources, "insertResources").mockResolvedValue([
			{ id: "resource-1", url: SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS.linkUrl },
		]),
		storeSpy: spyOn(storeResources, "storeFetchedBody").mockResolvedValue(),
		judgeSpy: spyOn(resourceScoring, "judgeResourceSafety").mockResolvedValue(isUnsafe),
		paidCallSpy: spyOn(userPaidCalls, "runUserPaidCall"),
	}
}

test("a safe page is fetched on the author's budget, judged on the author's key, and its body is stored", async () => {
	const { fetchSpy, insertSpy, storeSpy, judgeSpy, paidCallSpy } = stubLinkTopicPostScreen()
	paidCallSpy.mockImplementation(async (_paidCall, runCall) => ({
		status: "ran",
		callResult: (await runCall()).callResult,
	}))
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("read")

	// the fetch is the author's topicPostPageFetch spend, and the judgment reads the page on the author's key
	expect(paidCallSpy.mock.calls[0]?.[0]).toMatchObject({ userId: "author-1", kind: "topicPostPageFetch" })
	expect(fetchSpy).toHaveBeenCalledTimes(1)
	expect(insertSpy).toHaveBeenCalledWith([{ url: "https://example.com/essay", kind: "read" }])
	expect(judgeSpy).toHaveBeenCalledWith({
		resourceId: "resource-1",
		resourceContent: FETCH_CONTENT_RESULT.text,
		topicContext: "Home espresso\n\nGrinders",
		litellmApiKey: "author-key",
		signal: expect.any(AbortSignal),
	})
	expect(storeSpy).toHaveBeenCalledWith("resource-1", {
		markdown: FETCH_CONTENT_RESULT.text,
		etag: null,
		lastModified: null,
	})
})

test("an unsafe page is unsafe, and its body is not stored", async () => {
	const { storeSpy, paidCallSpy } = stubLinkTopicPostScreen({ isUnsafe: true })
	paidCallSpy.mockImplementation(async (_paidCall, runCall) => ({
		status: "ran",
		callResult: (await runCall()).callResult,
	}))
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("unsafe")
	expect(storeSpy).not.toHaveBeenCalled()
})

test("a Resource already marked unsafe is unsafe with no fetch and no judgment", async () => {
	const { fetchSpy, judgeSpy, paidCallSpy } = stubLinkTopicPostScreen({ storedResource: ["resource-1", true] })
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("unsafe")
	expect(paidCallSpy).not.toHaveBeenCalled()
	expect(fetchSpy).not.toHaveBeenCalled()
	expect(judgeSpy).not.toHaveBeenCalled()
})

test("stored text is judged with no fetch, no new Resource, and no body stored again", async () => {
	const { insertSpy, storeSpy, judgeSpy, paidCallSpy } = stubLinkTopicPostScreen({
		storedResource: ["resource-1", false],
		storedMarkdown: "A stored essay.",
	})
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("read")
	expect(paidCallSpy).not.toHaveBeenCalled()
	expect(insertSpy).not.toHaveBeenCalled()
	expect(storeSpy).not.toHaveBeenCalled()
	expect(judgeSpy.mock.calls[0]?.[0]).toMatchObject({ resourceId: "resource-1", resourceContent: "A stored essay." })
})

test("a fetch that fails or times out is unread, and a spent budget is budgetSpent, with no judgment", async () => {
	// the fetch throws an error, as the time limit does once it passes
	const { judgeSpy, paidCallSpy } = stubLinkTopicPostScreen()
	paidCallSpy.mockRejectedValue(new Error("link topic post page fetch timed out"))
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("unread")

	// the author's budget is spent, so nothing is fetched
	paidCallSpy.mockResolvedValue({ status: "budgetSpent" })
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("budgetSpent")
	expect(judgeSpy).not.toHaveBeenCalled()
})

test("the stored text is read only as far as the judgment reads, and the fetch's requests end at the time limit", async () => {
	const { fetchSpy, paidCallSpy } = stubLinkTopicPostScreen()
	paidCallSpy.mockImplementation(async (_paidCall, runCall) => ({
		status: "ran",
		callResult: (await runCall()).callResult,
	}))
	await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)

	// the stored page is read up to the judgment's limit, and the fetch takes a deadline and an abort signal
	expect(ingestUrl.loadStoredPage).toHaveBeenCalledWith("https://example.com/essay", {
		maxChars: resourceScoring.MAX_SCORE_CHARS,
	})
	const fetchOptions = fetchSpy.mock.calls[0]?.[2] as {
		scrapeAttempts: number
		waitDeadlineAt: number
		signal: AbortSignal
	}
	expect(fetchOptions.scrapeAttempts).toBe(1)
	expect(fetchOptions.waitDeadlineAt).toBeLessThanOrEqual(Date.now() + 3_000)
	expect(fetchOptions.signal).toBeInstanceOf(AbortSignal)
})

test("a judgment that fails is unchecked, and one the spent budget rejects is budgetSpent", async () => {
	// stored text, whose judgment throws an error
	const { judgeSpy } = stubLinkTopicPostScreen({ storedResource: ["resource-1", false], storedMarkdown: "An essay." })
	judgeSpy.mockRejectedValue(new Error("the model call failed"))
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("unchecked")

	// the proxy rejects the judgment because the author's budget is spent
	const budgetBody = '{"error":{"message":"Budget has been exceeded!","type":"budget_exceeded","code":"429"}}'
	judgeSpy.mockRejectedValue(Object.assign(new Error("budget"), { statusCode: 429, responseBody: budgetBody }))
	expect(await screenLinkTopicPostPage(SCREEN_LINK_TOPIC_POST_PAGE_OPTIONS)).toBe("budgetSpent")
})
