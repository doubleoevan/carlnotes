import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as store from "@carlnotes/db/store"
import { toTopicVideoImageSizeKeys } from "@carlnotes/db/topicVideoKeys"
import sharp from "sharp"
import { fillTopicVideoImageSizes } from "./topicVideoImageSizes"

afterEach(() => mock.restore())

test("a partial poster backfill writes only its missing file, and its next pass reads no bytes", async () => {
	// remove one poster variant from storage
	const keys = toTopicVideoImageSizeKeys("episode", "hash")
	const missing = keys.find((key) => key.endsWith("page@2x.webp"))!
	const existing = new Set(keys.filter((key) => key !== missing))
	// encode the original poster
	const bytes = await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#fff" } })
		.jpeg()
		.toBuffer()
	// intercept poster reads and writes
	const readPoster = spyOn(store, "getAttachmentBytes").mockResolvedValue(bytes)
	spyOn(store, "listStoredObjectKeys").mockImplementation(async () => [...existing])
	const write = spyOn(store, "uploadAttachment").mockImplementation(async (key, data, type) => {
		// check the missing variant’s dimensions and type
		expect(key).toBe(missing)
		expect(type).toBe("image/webp")
		expect(await sharp(data).metadata()).toMatchObject({ width: 768, height: 432, format: "webp" })
		existing.add(key)
	})
	// run the repair twice and compare storage calls
	expect(await fillTopicVideoImageSizes("episode", "hash")).toBe(1)
	expect(await fillTopicVideoImageSizes("episode", "hash")).toBe(0)
	expect(write).toHaveBeenCalledTimes(1)
	expect(readPoster).toHaveBeenCalledTimes(1)
})
