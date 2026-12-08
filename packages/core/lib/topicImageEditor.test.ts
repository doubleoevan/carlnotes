// topic image editor tests: the key an editor mounts under changes with the month's regeneration count, the image's
// origin, and whether the image is unchecked
import { expect, test } from "bun:test"
import { toEditImageDialogTitle, toTopicImageEditorKey } from "./topicImageEditor"

test("only the inspection's own header image uses the inspection title", () => {
	// ordinary topics and an inspection's podcast keep their own labels
	expect(toEditImageDialogTitle({ kind: "topic", inspectionKind: "performance" })).toBe("Edit inspection image")
	expect(toEditImageDialogTitle({ kind: "topic", inspectionKind: null })).toBe("Edit topic image")
	expect(toEditImageDialogTitle({ kind: "topic" })).toBe("Edit topic image")
	expect(toEditImageDialogTitle({ kind: "podcastEpisode", inspectionKind: "performance" })).toBe("Edit podcast image")
})

test("an editor mounts again once its image is unchecked, and once the image is published", () => {
	const uploadedImage = { imageRegenerationQuota: { used: 3 }, imageOrigin: "uploaded" }
	const publishedKey = toTopicImageEditorKey(uploadedImage)

	// an unchecked image of the same origin and count mounts under its own key
	expect(toTopicImageEditorKey({ ...uploadedImage, isImageUnchecked: true })).not.toBe(publishedKey)
	expect(toTopicImageEditorKey({ ...uploadedImage, isImageUnchecked: false })).toBe(publishedKey)

	// the count and the origin still change the key
	expect(toTopicImageEditorKey({ ...uploadedImage, imageRegenerationQuota: { used: 4 } })).not.toBe(publishedKey)
	expect(toTopicImageEditorKey({ ...uploadedImage, imageOrigin: "generated" })).not.toBe(publishedKey)
})
