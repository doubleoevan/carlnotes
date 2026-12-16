// a film's generated chapter images, with the connection pool, storage, and the model calls stubbed: what reaches the
// scene writer, each image's framing, its moderation and storage, the unchecked key an image waits under, the marker a
// rejection leaves, the stored image a second attempt reuses, a stopped render, and who pays
import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import {
	type ChapterImageGenerationSpies,
	ORIGINAL,
	OWNER_BILLING,
	STORED_JPEG,
	stubChapterImageGenerations,
	stubChapterReads,
	toCostUpdates,
} from "./chapterImageTestFixtures"
import { loadGeneratedChapterImages } from "./generatedChapterImages"

// the spies the tests read
let writeScene: ChapterImageGenerationSpies["writeScene"]
let renderOriginal: ChapterImageGenerationSpies["renderOriginal"]
let classifyImage: ChapterImageGenerationSpies["classifyImage"]
let attachmentExists: ChapterImageGenerationSpies["attachmentExists"]
let upload: ChapterImageGenerationSpies["upload"]
let storedObjects: ChapterImageGenerationSpies["storedObjects"]

// the owner's key, the error reports, and the owner's spend cutoff, which the image generations never read
let provisionKey: ChapterImageGenerationSpies["provisionKey"]
let reportError: ChapterImageGenerationSpies["reportError"]
let isCutoffPassed: ChapterImageGenerationSpies["isCutoffPassed"]

// an image generation that succeeds on the owner's key, an image the moderation passes, and nothing stored yet
beforeEach(() => {
	;({
		writeScene,
		renderOriginal,
		classifyImage,
		attachmentExists,
		upload,
		storedObjects,
		provisionKey,
		reportError,
		isCutoffPassed,
	} = stubChapterImageGenerations())
})

// put the pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("only the Finding's title and public relevance explanation reach the scene writer", async () => {
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [{ position: 2, imageNumber: 0 }]
	const generatedChapterImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })
	expect(generatedChapterImages.jpegBytesByPosition.get(2)).toEqual([ORIGINAL.jpegBytes])

	// the scene is written from the two public fields in the film's framing, on the owner's key
	const [sceneInput] = writeScene.mock.calls[0] ?? []
	expect(sceneInput).toEqual({
		topicName: "Finding 2",
		topicPrompt: "Why 2 matters",
		tags: [],
		findingTitles: [],
		framing: expect.stringContaining("a wide establishing shot"),
		litellmApiKey: "sk-owner",
	})

	// the image is generated in the film house style at the film's size, on the same key
	expect(renderOriginal.mock.calls[0]?.[0]).toMatchObject({
		scene: expect.any(Function),
		isHouseStyle: true,
		litellmApiKey: "sk-owner",
		format: { stylePromptName: "topic-video-image-style", aspectRatio: "16:9" },
	})

	// the one read joins the chapter to its Resource and its Finding, and no private annotation or Personal sources table
	const [chapterRead] = sentQueries.filter((sentQuery) => sentQuery.text.startsWith("select"))
	expect(chapterRead?.text).toContain('"findings"."relevance_explanation"')
	expect(chapterRead?.text).toContain('"resources"."title"')
	expect(sentQueries.some((sentQuery) => /annotation|personal_source|comments|notes/.test(sentQuery.text))).toBe(false)
})

test("a chapter's second generated image takes another framing, from the same public words", async () => {
	stubChapterReads()
	const generatedChapterImageRefs = [0, 1, 2].map((imageNumber) => ({ position: 2, imageNumber }))
	await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })

	// three image generations, each in a framing of its own
	const sceneInputs = writeScene.mock.calls.map(([sceneInput]: [{ framing: string; topicName: string }]) => sceneInput)
	const framings = sceneInputs.map((sceneInput: { framing: string }) => sceneInput.framing)
	expect(new Set(framings).size).toBe(3)
	expect(framings.some((framing: string) => framing.includes("a close view of one telling detail"))).toBe(true)

	// every scene reads the same title and explanation, and nothing else
	for (const sceneInput of sceneInputs) {
		expect(sceneInput).toMatchObject({
			topicName: "Finding 2",
			topicPrompt: "Why 2 matters",
			tags: [],
			findingTitles: [],
		})
	}
})

test("a generated image is checked, stored under its chapter's numbered key, and billed to the film", async () => {
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [
		{ position: 3, imageNumber: 0 },
		{ position: 3, imageNumber: 1 },
	]
	const generatedChapterImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })
	expect(generatedChapterImages.newlyGeneratedChapterImageCount).toBe(2)

	// the moderation reads the jpeg as a data url, and the first jpeg keeps the key the api serves. nothing unchecked
	// is left once both images pass
	expect(classifyImage.mock.calls[0]?.[0].dataUrl).toStartWith("data:image/jpeg;base64,")
	expect([...storedObjects.keys()].toSorted()).toEqual([
		"episodes/episode-1/video/chapter-3-image-s2-1.jpg",
		"episodes/episode-1/video/chapter-3-image-s2.jpg",
	])

	// the film row takes each image generation's cost
	const costUpdates = toCostUpdates(sentQueries)
	expect(costUpdates).toHaveLength(2)
	expect(costUpdates[0]?.text).toContain('"cost" = "topic_videos"."cost" + $1')
	expect(Number(costUpdates[0]?.values[0])).toBeGreaterThan(0)
	expect(costUpdates[0]?.values).toContain("episode-1")
	// verify the individual spend records
	const spends = sentQueries.filter(({ text }) => text.startsWith('insert into "spends"'))
	expect(spends).toHaveLength(2)
	for (const spend of spends) {
		expect(spend.values).toEqual(
			expect.arrayContaining(["topicVideoChapterImage", "owner-1", "episode-1", Number(costUpdates[0]?.values[0])]),
		)
	}
})

test("a second attempt reuses the stored image and generates nothing", async () => {
	attachmentExists.mockResolvedValue(true)
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [{ position: 1, imageNumber: 0 }]
	const generatedChapterImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })
	expect(generatedChapterImages.jpegBytesByPosition.get(1)).toEqual([STORED_JPEG])

	// nothing is generated or billed
	expect(generatedChapterImages.newlyGeneratedChapterImageCount).toBe(0)
	expect(renderOriginal).not.toHaveBeenCalled()
	expect(toCostUpdates(sentQueries)).toEqual([])
})

test("a call that skips image generation reuses the stored image and generates none in place of the others", async () => {
	// the first image is stored and the second is not
	attachmentExists.mockImplementation(async (objectKey: string) => objectKey.endsWith("chapter-1-image-s2.jpg"))
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [
		{ position: 1, imageNumber: 0 },
		{ position: 1, imageNumber: 1 },
	]
	const generatedChapterImages = await loadGeneratedChapterImages({
		...OWNER_BILLING,
		isChapterImageGenerationSkipped: true,
		generatedChapterImageRefs,
	})

	// the stored image alone, with nothing generated or billed and no key provisioned
	expect(generatedChapterImages.jpegBytesByPosition.get(1)).toEqual([STORED_JPEG])
	expect(generatedChapterImages.newlyGeneratedChapterImageCount).toBe(0)
	expect(renderOriginal).not.toHaveBeenCalled()
	expect(provisionKey).not.toHaveBeenCalled()
	expect(toCostUpdates(sentQueries)).toEqual([])
})

test("the platform's image generations use the master key and add no cost to the film", async () => {
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [{ position: 1, imageNumber: 0 }]
	const generatedChapterImages = await loadGeneratedChapterImages({
		...OWNER_BILLING,
		isPlatformBilled: true,
		generatedChapterImageRefs,
	})
	expect(generatedChapterImages.newlyGeneratedChapterImageCount).toBe(1)
	expect(provisionKey).not.toHaveBeenCalled()
	expect(renderOriginal.mock.calls[0]?.[0].litellmApiKey).toBeUndefined()
	expect(toCostUpdates(sentQueries)).toEqual([])

	// the image's cost is the platform's: a spends row for the film, with no user
	const platformSpend = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "spends"'))
	expect(platformSpend?.values).toEqual(expect.arrayContaining(["topicVideoChapterImage", "episode-1"]))
	expect(platformSpend?.values).not.toContain("owner-1")
})

test("an owner past the spend cutoff still generates every image", async () => {
	// the owner is past the cutoff before the image generations start
	stubChapterReads()
	isCutoffPassed.mockResolvedValue(true)
	const generatedChapterImageRefs = [
		{ position: 1, imageNumber: 0 },
		{ position: 1, imageNumber: 1 },
		{ position: 1, imageNumber: 2 },
	]

	// every image is generated, and the owner's spend is never read
	const ownerImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })
	expect(ownerImages.newlyGeneratedChapterImageCount).toBe(3)
	expect(renderOriginal).toHaveBeenCalledTimes(3)
	expect(isCutoffPassed).not.toHaveBeenCalled()
})

test("a stopped render generates nothing more and throws an error", async () => {
	// the signal is aborted before the image generations start
	stubChapterReads()
	const stoppedRender = new AbortController()
	stoppedRender.abort(new Error("the render was stopped"))
	const generatedChapterImageRefs = [{ position: 1, imageNumber: 0 }]
	const stoppedGenerations = loadGeneratedChapterImages({
		...OWNER_BILLING,
		signal: stoppedRender.signal,
		generatedChapterImageRefs,
	})
	await expect(stoppedGenerations).rejects.toThrow("the render was stopped")
	expect(renderOriginal).not.toHaveBeenCalled()
	expect(reportError).not.toHaveBeenCalled()
})

// the keys of chapter 1's first generated image: the one the api serves, and the two that hold its check
const SERVED_KEY = "episodes/episode-1/video/chapter-1-image-s2.jpg"
const UNCHECKED_KEY = "episodes/episode-1/video/chapter-1-image-s2-unchecked.jpg"
const REJECTED_KEY = "episodes/episode-1/video/chapter-1-image-s2-rejected"

// the keys that were uploaded to, in order
function toUploadedKeys(): string[] {
	return upload.mock.calls.map(([objectKey]: [string]) => objectKey)
}

test("an image waits under its unchecked key until the moderation has passed it", async () => {
	// the served key holds nothing while the check runs
	const storedKeysDuringCheck: string[][] = []
	classifyImage.mockImplementation(async () => {
		storedKeysDuringCheck.push([...storedObjects.keys()])
		return { outcome: "classified", verdict: { isViolation: false, category: null } }
	})
	stubChapterReads()
	await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs: [{ position: 1, imageNumber: 0 }] })
	expect(storedKeysDuringCheck).toEqual([[UNCHECKED_KEY]])

	// the pass puts the image under the served key, and the unchecked one goes
	expect(toUploadedKeys()).toEqual([UNCHECKED_KEY, SERVED_KEY])
	expect([...storedObjects.keys()]).toEqual([SERVED_KEY])
})

test("an image the moderation flags is billed once, never served, and never generated again", async () => {
	classifyImage.mockResolvedValue({ outcome: "classified", verdict: { isViolation: true, category: "violence" } })
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [{ position: 1, imageNumber: 0 }]
	const generatedChapterImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })

	// the image generation is billed, and its image is not shown. a marker is all that is left of it
	expect(generatedChapterImages.jpegBytesByPosition.size).toBe(0)
	expect(toCostUpdates(sentQueries)).toHaveLength(1)
	expect([...storedObjects.keys()]).toEqual([REJECTED_KEY])

	// a second render finds the marker: no image generation, no check, no cost, and nothing at the served key
	const laterRenderImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })
	expect(laterRenderImages.jpegBytesByPosition.size).toBe(0)
	expect(renderOriginal).toHaveBeenCalledTimes(1)
	expect(classifyImage).toHaveBeenCalledTimes(1)
	expect(toCostUpdates(sentQueries)).toHaveLength(1)
	expect(toUploadedKeys()).not.toContain(SERVED_KEY)
})

test("a check that fails to run keeps the image, and the next attempt checks it with no second generation", async () => {
	// the moderation cannot be reached on the first attempt
	classifyImage.mockResolvedValueOnce({ outcome: "failed", error: new Error("the moderation endpoint returned 503") })
	const sentQueries = stubChapterReads()
	const generatedChapterImageRefs = [{ position: 1, imageNumber: 0 }]
	const firstAttemptImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })

	// the image is left out, the failed check is reported, and the paid image stays under its unchecked key
	expect(firstAttemptImages.jpegBytesByPosition.size).toBe(0)
	expect(reportError).toHaveBeenCalledTimes(1)
	expect([...storedObjects.keys()]).toEqual([UNCHECKED_KEY])

	// the next attempt checks the kept image, serves it, and generates and bills nothing more
	const secondAttemptImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })
	expect(secondAttemptImages.jpegBytesByPosition.get(1)).toEqual([ORIGINAL.jpegBytes])
	expect(secondAttemptImages.newlyGeneratedChapterImageCount).toBe(0)
	expect(renderOriginal).toHaveBeenCalledTimes(1)
	expect(toCostUpdates(sentQueries)).toHaveLength(1)
	expect([...storedObjects.keys()]).toEqual([SERVED_KEY])
})

test("an image the moderation cannot read is rejected like a flagged one", async () => {
	classifyImage.mockResolvedValue({ outcome: "unreadable" })
	stubChapterReads()
	await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs: [{ position: 1, imageNumber: 0 }] })
	expect([...storedObjects.keys()]).toEqual([REJECTED_KEY])
})

test("a skipped moderation check lets the image through", async () => {
	classifyImage.mockResolvedValue({ outcome: "skipped" })
	stubChapterReads()
	const generatedChapterImageRefs = [{ position: 1, imageNumber: 0 }]
	const generatedChapterImages = await loadGeneratedChapterImages({ ...OWNER_BILLING, generatedChapterImageRefs })

	// the image is stored and shown
	expect(generatedChapterImages.jpegBytesByPosition.get(1)).toEqual([ORIGINAL.jpegBytes])
	expect([...storedObjects.keys()]).toEqual([SERVED_KEY])
})
