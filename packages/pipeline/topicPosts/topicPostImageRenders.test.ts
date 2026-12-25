// Topic Post image tests: the Topic Post's page and its replaced files leave the edge after a regenerate and an upload,
// the visitor pages leave the cache after any new image, a private Topic's Topic Post and an unchanged image purge
// nothing, and a publish draws an image only for a Topic Post that has none
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import * as edgePurge from "@carlnotes/server/edgePurge"
import * as topicImageRenders from "../topicImages/topicImageRenders"
import { replaceTopicPostImage, startTopicPostCreateImageRender } from "./topicPostImageRenders"

// put back the connection pool and the module mocks after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the spy on the visitor page clear, which each stub sets up again
let clearVisitorPagesSpy: ReturnType<typeof spyOn>

// the post's read inside the replace: the image it had, and its Topic with its visibility
function stubTopicPost(previousHash: string | null, visibility: "public" | "private"): ReturnType<typeof spyOn> {
	stubConnectionPool(({ text }) => (text.startsWith("select") ? [[previousHash, "topic-1", visibility]] : []))
	clearVisitorPagesSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	clearVisitorPagesSpy.mockClear()
	return spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
}

// a regenerate's replace, which closes its render, and an upload's, which has none
const REGENERATE = {
	topicPostId: "post-1",
	renderId: "render-1",
	origin: "generated",
	imagePrompt: null,
	costDollars: 0.04,
} as const
const UPLOAD = { topicPostId: "post-1", renderId: null, origin: "uploaded", imagePrompt: null, costDollars: 0 } as const

test("a regenerate and an upload each purge the post's page tag, and the replaced files' tag", async () => {
	const purgeSpy = stubTopicPost("old-hash", "public")
	await replaceTopicPostImage({ ...REGENERATE, hash: "new-hash" })
	expect(purgeSpy.mock.calls).toEqual([["topic-post:post-1", "topic-image:topic-1"]])
	expect(clearVisitorPagesSpy.mock.calls).toEqual([["topic-1"]])

	// an upload over the regenerated image
	purgeSpy.mockClear()
	await replaceTopicPostImage({ ...UPLOAD, hash: "upload-hash" })
	expect(purgeSpy.mock.calls).toEqual([["topic-post:post-1", "topic-image:topic-1"]])
})

test("a first image purges the page alone, since no file was replaced", async () => {
	const purgeSpy = stubTopicPost(null, "public")
	await replaceTopicPostImage({ ...REGENERATE, hash: "new-hash" })
	expect(purgeSpy.mock.calls).toEqual([["topic-post:post-1"]])
})

test("a private Topic's post, and an image that came back under its own hash, purge nothing", async () => {
	const privatePurgeSpy = stubTopicPost("old-hash", "private")
	await replaceTopicPostImage({ ...REGENERATE, hash: "new-hash" })
	expect(privatePurgeSpy).not.toHaveBeenCalled()
	expect(clearVisitorPagesSpy.mock.calls).toEqual([["topic-1"]])

	// the same bytes under the same hash
	const sameHashPurgeSpy = stubTopicPost("same-hash", "public")
	await replaceTopicPostImage({ ...UPLOAD, hash: "same-hash" })
	expect(sameHashPurgeSpy).not.toHaveBeenCalled()
	expect(clearVisitorPagesSpy).not.toHaveBeenCalled()
})

test("a guarded replace keeps a Topic Post whose image or link changed, and schedules the new files' deletion", async () => {
	// the Topic Post read inside the replace now has an uploaded image in place of the one the caller read
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select") ? [["upload-hash", "topic-1", "public", "https://example.com/essay"]] : [],
	)
	const purgeSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	const expectedImageAndLink = { imageHash: null, linkUrl: "https://example.com/essay" }
	expect(
		await replaceTopicPostImage({ ...UPLOAD, origin: "linkPreview", hash: "page-hash", expectedImageAndLink }),
	).toBe(false)

	// no image is written and nothing leaves the cache, and the page's files go after the grace
	expect(sentQueries.some(({ text }) => text.startsWith("update"))).toBe(false)
	expect(sentQueries.some(({ values }) => values.some((value) => String(value).includes("page-hash")))).toBe(true)
	expect(purgeSpy).not.toHaveBeenCalled()

	// the same Topic Post with the image and the link the caller read takes the new image
	stubConnectionPool(({ text }) =>
		text.startsWith("select") ? [[null, "topic-1", "public", "https://example.com/essay"]] : [],
	)
	expect(
		await replaceTopicPostImage({ ...UPLOAD, origin: "linkPreview", hash: "page-hash", expectedImageAndLink }),
	).toBe(true)
	expect(purgeSpy.mock.calls).toEqual([["topic-post:post-1"]])
})

test("a publish draws an image for a Topic Post with none, and none for a Topic Post whose link page gave it one", async () => {
	// the Topic Post's row: its Topic, its author, when it was published, and the image it has
	let imageHash: string | null = null
	stubConnectionPool(() => [["topic-1", "member-1", new Date(), imageHash]])
	const renderSpy = spyOn(topicImageRenders, "startTopicImageRender").mockResolvedValue("render-1")

	// no image starts a drawn one billed to the author
	expect(await startTopicPostCreateImageRender("post-1")).toBe("render-1")
	expect(renderSpy.mock.calls[0]?.[0]).toMatchObject({
		topicId: "topic-1",
		topicPostId: "post-1",
		userId: "member-1",
		kind: "create",
	})

	// an image the publish already set starts nothing
	imageHash = "link-preview-hash"
	expect(await startTopicPostCreateImageRender("post-1")).toBeNull()
	expect(renderSpy).toHaveBeenCalledTimes(1)
})
