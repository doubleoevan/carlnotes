import { TOPIC_VIDEO_IMAGE_PIXELS } from "@carlnotes/contracts/topicImages"
import { getAttachmentBytes, listStoredObjectKeys, uploadAttachment } from "@carlnotes/db/store"
import { toTopicVideoImageKey, toTopicVideoImageSizeKeys } from "@carlnotes/db/topicVideoKeys"
import { toTopicImageFiles } from "../topicImages/topicImageFiles"

/** A retry writes only missing sizes from the same immutable poster and never requests another drawing. */
export async function fillTopicVideoImageSizes(
	episodeId: string,
	imageHash: string,
	poster?: Uint8Array,
): Promise<number> {
	const posterKey = toTopicVideoImageKey(episodeId, imageHash)
	const folder = `${posterKey.slice(0, -4)}/`
	const existing = new Set(await listStoredObjectKeys(folder))
	const missing = new Set(
		toTopicVideoImageSizeKeys(episodeId, imageHash)
			.filter((key) => !existing.has(key))
			.map((key) => key.slice(folder.length)),
	)
	if (!missing.size) {
		return 0
	}

	// Decode this poster once per requested size and publish each file under its content revision.
	const files = await toTopicImageFiles(
		poster ?? (await getAttachmentBytes(posterKey)),
		TOPIC_VIDEO_IMAGE_PIXELS,
		missing,
	)
	for (const file of files) {
		await uploadAttachment(folder + file.fileName, file.bytes, "image/webp")
	}
	return files.length
}
