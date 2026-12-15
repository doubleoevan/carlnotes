// exercise the upload after the renderer finishes the file on disk
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as store from "@carlnotes/db/store"
import { decryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { uploadTopicVideoFile } from "./topicVideoRows"

afterEach(() => mock.restore())

test("initial and replacement captions use the render attempt's key and authenticated bytes", async () => {
	const captionsDirectory = await mkdtemp(join(tmpdir(), "caption-test-"))
	const captionsPath = join(captionsDirectory, "captions.vtt")
	const privateInspectionWebVtt = "WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nA private script\n"
	// track the pending key separately from the upload
	const pendingDeletionSpy = spyOn(store, "recordPendingObjectDeletionBeforeUpload").mockResolvedValue()
	const mediaUploadSpy = spyOn(store, "uploadPodcastEpisodeFile").mockResolvedValue()
	const protectedUploadSpy = spyOn(store, "uploadAttachment").mockResolvedValue()
	try {
		await Bun.write(captionsPath, privateInspectionWebVtt)
		// replacements use the render attempt's own key
		for (const captionsKey of ["version/captions.vtt", "version/replacement-attempt.vtt"]) {
			const uploadedKeys: string[] = []
			await uploadTopicVideoFile({
				key: captionsKey,
				filePath: captionsPath,
				uploadedKeys,
				contentType: "text/vtt",
				isProtectedCaptionsFile: true,
			})
			expect(uploadedKeys).toEqual([captionsKey])
			expect(pendingDeletionSpy).toHaveBeenCalledWith(captionsKey)
			// the bucket receives the standalone transcript in its authenticated frame
			const [storedKey, encryptedCaptionBytes, storedContentType] = protectedUploadSpy.mock.calls.at(-1) ?? []
			expect(storedKey).toBe(captionsKey)
			expect(storedContentType).toBe("text/vtt; carlnotes=enc2")
			expect(Buffer.from(encryptedCaptionBytes ?? []).includes("private script")).toBe(false)
			expect(new TextDecoder().decode(decryptPrivateBytes(encryptedCaptionBytes ?? new Uint8Array()))).toBe(
				privateInspectionWebVtt,
			)
		}

		// leave the public WebVTT and film on the ordinary streaming uploader
		for (const contentType of ["text/vtt", "video/mp4"]) {
			await uploadTopicVideoFile({ key: "public", filePath: captionsPath, uploadedKeys: [], contentType })
		}
		expect(mediaUploadSpy).toHaveBeenCalledTimes(2)
		const uploadAbortController = new AbortController()
		uploadAbortController.abort()
		await expect(
			uploadTopicVideoFile({
				key: "aborted",
				filePath: captionsPath,
				uploadedKeys: [],
				contentType: "text/vtt",
				isProtectedCaptionsFile: true,
				signal: uploadAbortController.signal,
			}),
		).rejects.toThrow()
		expect(protectedUploadSpy).toHaveBeenCalledTimes(2)
	} finally {
		await rm(captionsDirectory, { recursive: true, force: true })
	}
})
