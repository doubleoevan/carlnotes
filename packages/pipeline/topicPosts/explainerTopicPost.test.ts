// the explainer Topic Post without a database: which Topics get it, and what makes it due again. the integration
// test in the api app has its writes
import { afterEach, expect, spyOn, test } from "bun:test"
import type { TopicKind } from "@carlnotes/contracts/enums"
import { EXPLAINER_ARTICLE } from "@carlnotes/contracts/inspectionsExplainer"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { isExplainerTopicPostDue, saveExplainerTopicPost } from "./explainerTopicPost"
import * as linkTopicPostScreen from "./linkTopicPostScreen"

const ARTICLE_PATH = "/topics/docs-1/documentation/posts/article-1/how-carlnotes-inspections-work"
const ARTICLE_URL = `https://carlnotes.test${ARTICLE_PATH}`

// the parts of a stored Topic that a test changes, and a complete link Topic Post in the order of the selected columns
type StoredTopic = { topicKind?: TopicKind; explainerTopicPostId?: string | null; topicPost?: unknown[] | null }
const COMPLETE_TOPIC_POST_ROW = ["post-1", 1, ARTICLE_URL, "Why it matters here.", "hash", "linkPreview"]

const restoreEnvSettings = saveEnvSettings(["BETTER_AUTH_URL"])
afterEach(() => {
	EXPLAINER_ARTICLE.path = null
	restoreEnvSettings()
	restoreConnectionPool()
})

// stub the article as published on a public Topic, and the Topic of the Scan
function stubTopic({ topicKind = "skill", explainerTopicPostId = null, topicPost = null }: StoredTopic): SentQuery[] {
	restoreConnectionPool()
	EXPLAINER_ARTICLE.path = ARTICLE_PATH
	Bun.env.BETTER_AUTH_URL = "https://carlnotes.test"
	return stubConnectionPool(({ values }) =>
		values.includes("article-1")
			? [["article-1", "How CarlNotes inspections work", "docs-1", "Documentation"]]
			: [["topic-1", "owner-1", topicKind, explainerTopicPostId, ...(topicPost ?? Array(6).fill(null))]],
	)
}

test.each([null, "/docs/topics/skills/"])(
	"with the article's path %p nothing is read and nothing is published",
	async (articlePath) => {
		const sentQueries = stubTopic({})
		EXPLAINER_ARTICLE.path = articlePath
		expect(await isExplainerTopicPostDue("topic-1")).toBe(false)
		expect(await saveExplainerTopicPost("topic-1")).toBeNull()
		expect(sentQueries).toEqual([])
	},
)

test("only a Skill and the Releases Topic get the explainer Topic Post", async () => {
	const isExplainerDueByTopicKind: Partial<Record<TopicKind, boolean>> = {}
	for (const topicKind of ["topic", "inspection", "skill", "releases"] as const) {
		stubTopic({ topicKind })
		isExplainerDueByTopicKind[topicKind] = await isExplainerTopicPostDue("topic-1")
	}
	expect(isExplainerDueByTopicKind).toEqual({ topic: false, inspection: false, skill: true, releases: true })
})

test("the explainer Topic Post is due while a part is missing or its address is old, and never after it was deleted", async () => {
	const [topicPostId, topicPostVersion, linkUrl, topicPostSummary, imageHash, imageOrigin] = COMPLETE_TOPIC_POST_ROW
	const dueTopicPostCases: [string, unknown[] | null, boolean][] = [
		["complete", COMPLETE_TOPIC_POST_ROW, false],
		["without a summary", [topicPostId, topicPostVersion, linkUrl, null, imageHash, imageOrigin], true],
		["without an image", [topicPostId, topicPostVersion, linkUrl, topicPostSummary, null, null], true],
		[
			"at an old address",
			[
				topicPostId,
				topicPostVersion,
				"https://carlnotes.test/docs/topics/skills/",
				topicPostSummary,
				imageHash,
				imageOrigin,
			],
			true,
		],
		["deleted", null, false],
	]
	for (const [caseName, topicPost, isExplainerDue] of dueTopicPostCases) {
		stubTopic({ explainerTopicPostId: "post-1", topicPost })
		expect([caseName, await isExplainerTopicPostDue("topic-1")]).toEqual([caseName, isExplainerDue])
	}
})

test("an article that the page screen did not read leaves the Topic without a write", async () => {
	const sentQueries = stubTopic({})
	const screenPageSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("unread")
	expect(await saveExplainerTopicPost("topic-1")).toBeNull()

	// the owner's budget pays for the page screen
	expect(screenPageSpy.mock.calls).toEqual([[{ userId: "owner-1", topicId: "topic-1", linkUrl: ARTICLE_URL }]])
	expect(sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
	screenPageSpy.mockRestore()
})
