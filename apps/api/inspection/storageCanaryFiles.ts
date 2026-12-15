// check file access independently of the Topic's own visibility and of the currently selected repository
import { spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { rotateTopicFiles } from "@carlnotes/db/encryptedObjects"
import { inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import { uploadAttachment } from "@carlnotes/db/store"
import * as litellm from "@carlnotes/models/litellm"
import { ingestAttachment } from "@carlnotes/pipeline/attach"
import * as retrieval from "@carlnotes/pipeline/chat/retrieveDocs"
import { loadTopicVideoPodcastEpisode } from "@carlnotes/pipeline/topicVideo/topicVideoInputs"
import { and, eq, inArray, sql } from "drizzle-orm"
import { toRegisteredTools, toResultText } from "../mcp/toolTestFixtures"
import { loadReadyTopicVideoFiles } from "../podcast/topicVideos"
import type { toSignedInApp } from "../testSession"
import { checkCanaryCache, checkStorageSample, type startCanaryBucket } from "./storageCanary"

type VerifyUploadAccessOptions = {
	topicOwnerApp: ReturnType<typeof toSignedInApp>
	teamNonMemberApp: ReturnType<typeof toSignedInApp>
	canaryBucket: ReturnType<typeof startCanaryBucket>
	topicOwnerId: string
	attachmentTextMarker: string
}

/**
 * Verifies owner-only download and removal on each type of Topic.
 */
export async function verifyUploadAccess({
	topicOwnerApp,
	teamNonMemberApp,
	canaryBucket,
	topicOwnerId,
	attachmentTextMarker,
}: VerifyUploadAccessOptions): Promise<void> {
	for (const topicVisibility of ["public", "invite", "private"] as const) {
		const attachmentTopicId = crypto.randomUUID()
		await db
			.insert(topics)
			.values({ id: attachmentTopicId, ownerId: topicOwnerId, visibility: topicVisibility, name: "Files" })
		// each visibility uses the same content to isolate the access check
		const attachmentBytes = new TextEncoder().encode(attachmentTextMarker)
		const uploadedAttachment = await ingestAttachment({
			topicId: attachmentTopicId,
			filename: "notes.txt",
			contentType: "text/plain",
			bytes: attachmentBytes,
		})
		const attachmentPath = `/attachments/${uploadedAttachment.id}`
		const storedAttachment = canaryBucket.files.get(uploadedAttachment.objectKey)
		if (!storedAttachment || Buffer.from(storedAttachment.bytes).includes(attachmentTextMarker)) {
			throw new Error("Unprotected upload")
		}

		// an owner may read pending files, another reader gets no file even on a public Topic
		const ownerDownloadResponse = await topicOwnerApp.request(`${attachmentPath}/download`)
		const nonMemberDownloadResponse = await teamNonMemberApp.request(`${attachmentPath}/download`)
		// only the owner receives the original headers and bytes
		const downloadedAttachmentText = await ownerDownloadResponse.text()
		if (
			!ownerDownloadResponse.ok ||
			ownerDownloadResponse.headers.get("content-type") !== "text/plain" ||
			!ownerDownloadResponse.headers.get("content-disposition")?.includes("notes.txt") ||
			downloadedAttachmentText !== attachmentTextMarker ||
			nonMemberDownloadResponse.status !== 404
		) {
			// keep the original filename and text out of the failure
			throw new Error("Unexpected attachment response")
		}
		await verifyAttachmentPoll({
			topicOwnerApp,
			teamNonMemberApp,
			attachmentTextMarker,
			attachmentTopicId,
			attachmentId: uploadedAttachment.id,
			isPublicTopic: topicVisibility === "public",
		})

		// deleting just the file leaves the Topic intact
		if (
			!(await topicOwnerApp.request(attachmentPath, { method: "DELETE" })).ok ||
			canaryBucket.files.has(uploadedAttachment.objectKey)
		) {
			throw new Error("Individual file removal failed")
		}
		// remove the empty Topic before testing the next visibility
		await db.delete(topics).where(eq(topics.id, attachmentTopicId))
	}
}

type VerifyAttachmentPollOptions = Pick<
	VerifyUploadAccessOptions,
	"topicOwnerApp" | "teamNonMemberApp" | "attachmentTextMarker"
> & {
	attachmentTopicId: string
	attachmentId: string
	isPublicTopic: boolean
}

// keep an authorized context out of Redis and a public response
async function verifyAttachmentPoll({
	topicOwnerApp,
	teamNonMemberApp,
	attachmentTextMarker,
	attachmentTopicId,
	attachmentId,
	isPublicTopic,
}: VerifyAttachmentPollOptions): Promise<void> {
	// a Scan Topic can return extracted text in an owner's poll, but Redis must never store it
	await db
		.update(attachments)
		.set({ context: attachmentTextMarker, status: "ready" })
		.where(eq(attachments.id, attachmentId))
	const topicPollPath = `/topics/${attachmentTopicId}?poll=1`
	const ownerPollResponse = await topicOwnerApp.request(topicPollPath)
	const ownerTopicPage = (await ownerPollResponse.json()) as { attachments?: { context: string | null }[] }
	// check the response policy even if the poll bypassed Redis
	if (
		!ownerPollResponse.ok ||
		ownerPollResponse.headers.get("cache-control") !== "private, no-store" ||
		ownerTopicPage.attachments?.[0]?.context !== attachmentTextMarker
	) {
		throw new Error("Missing owner context")
	}
	// inspect Redis before the short poll lifetime ends
	await checkCanaryCache([attachmentTextMarker])
	// a reader who sees metadata must never trigger a decryption, even if a frame is damaged
	if (isPublicTopic) {
		await db.execute(sql`update attachments set context='enc2:broken:' where id=${attachmentId}`)
	}
	// a public reader sees metadata while the other two visibility levels stay gated
	const nonMemberPageResponse = await teamNonMemberApp.request(topicPollPath)
	const nonMemberPageText = await nonMemberPageResponse.text()
	checkStorageSample({
		location: "reader poll",
		sample: nonMemberPageText,
		forbiddenMarkers: [attachmentTextMarker, "enc2:"],
	})
	// an error unrelated to permission must fail the test
	if (!isPublicTopic && ![403, 404].includes(nonMemberPageResponse.status)) {
		throw new Error("Unexpected restricted Topic poll")
	}
	if (isPublicTopic && (!nonMemberPageResponse.ok || JSON.parse(nonMemberPageText).attachments[0]?.context !== null)) {
		throw new Error("Public reader lost attachment metadata")
	}
}

type VerifyCaptionAccessOptions = Pick<VerifyUploadAccessOptions, "topicOwnerId" | "canaryBucket"> & {
	inspectionTopicId: string
}

/**
 * Checks the render, playback and rotation decision on the same invite Topic.
 */
export async function verifyCaptionAccess({
	topicOwnerId,
	inspectionTopicId,
	canaryBucket,
}: VerifyCaptionAccessOptions): Promise<void> {
	const [publicInspection] = await db
		.select({ id: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.topicId, inspectionTopicId), eq(inspections.repositoryVisibility, "public")))
	if (!publicInspection) {
		throw new Error("Missing public control")
	}
	// use one invite Topic across all three provenance cases
	const podcastEpisodeIds: string[] = []
	for (const captionScenario of ["public", "missing", "scan"] as const) {
		const podcastEpisodeId = crypto.randomUUID()
		podcastEpisodeIds.push(podcastEpisodeId)
		const controlCaptionsKey = `controls/${podcastEpisodeId}.vtt`
		await db.insert(podcastEpisodes).values({
			id: podcastEpisodeId,
			ownerId: topicOwnerId,
			topicId: inspectionTopicId,
			status: "published",
			kind: captionScenario === "scan" ? "scan" : "inspection",
			inspectionId: captionScenario === "public" ? publicInspection.id : null,
		})
		await db
			.insert(topicVideos)
			.values({ podcastEpisodeId, status: "ready", captionsKey: controlCaptionsKey, filmKey: "film.mp4" })
		await uploadAttachment(controlCaptionsKey, new TextEncoder().encode("WEBVTT\n"), "text/vtt")

		// only the Inspection with no positive public provenance needs protection
		const shouldProtectCaptions = captionScenario === "missing"
		const renderPodcastEpisode = await loadTopicVideoPodcastEpisode(podcastEpisodeId)
		const topicVideoPlaybackFiles = await loadReadyTopicVideoFiles(podcastEpisodeId)
		// require the same decision from the renderer and the player
		if (
			renderPodcastEpisode?.isCaptionEncryptionRequired !== shouldProtectCaptions ||
			topicVideoPlaybackFiles?.isCaptionEncryptionRequired !== shouldProtectCaptions
		) {
			throw new Error("Unexpected caption scope")
		}
	}
	// a converted file and a current file share the protected set
	const captionRotationCounts = await rotateTopicFiles("captions")
	if (
		captionRotationCounts.rotatedCount !== 1 ||
		captionRotationCounts.currentCount !== 1 ||
		captionRotationCounts.skippedCount
	) {
		throw new Error("Unexpected caption conversion")
	}
	// keep test controls out of the later rotation counts
	await db.delete(podcastEpisodes).where(inArray(podcastEpisodes.id, podcastEpisodeIds))
	for (const podcastEpisodeId of podcastEpisodeIds) {
		canaryBucket.files.delete(`controls/${podcastEpisodeId}.vtt`)
	}
}

type VerifyToolAccessOptions = {
	topicOwnerId: string
	teamNonMemberId: string
	inspectionTopicId: string
	attachmentTextMarker: string
	allStorageMarkers: string[]
}

/**
 * Checks the real context tool and report card with no paid embeddings.
 */
export async function verifyToolAccess({
	topicOwnerId,
	teamNonMemberId,
	inspectionTopicId,
	attachmentTextMarker,
	allStorageMarkers,
}: VerifyToolAccessOptions): Promise<void> {
	// only replace the external calls. the Topic permissions and attachment reads use Postgres
	const loadLiteLLMKeySpy = spyOn(litellm, "loadUserOrPublicLiteLLMKey").mockResolvedValue("fixture")
	const embedRetrievalQuerySpy = spyOn(retrieval, "embedRetrievalQuery").mockResolvedValue([])
	try {
		for (const userId of [topicOwnerId, teamNonMemberId]) {
			// register a fresh tool set per caller to avoid reusing the owner’s permissions
			const registeredTools = toRegisteredTools({
				kind: "user",
				userId,
				plan: "free",
				clientName: "smoke",
				clientId: null,
			})
			const topicContextTool = registeredTools.get("read_topic_context")
			const inspectionReportTool = registeredTools.get("read_inspection_report_card")
			if (!topicContextTool || !inspectionReportTool) {
				throw new Error("Missing MCP tool")
			}

			// the context tool returns attachment text only to its owner
			const readTopicContextResult = await topicContextTool.handler({
				topic_id: inspectionTopicId,
				question: "Summarize the files",
			})
			if (toResultText(readTopicContextResult).includes(attachmentTextMarker) !== (userId === topicOwnerId)) {
				throw new Error("Unexpected MCP attachment access")
			}
			// allow only the attachment text in the Topic owner's answer
			const forbiddenContextMarkers =
				userId === topicOwnerId
					? allStorageMarkers.filter((storageMarker) => storageMarker !== attachmentTextMarker)
					: allStorageMarkers
			checkStorageSample({
				location: "MCP context",
				sample: JSON.stringify(readTopicContextResult),
				forbiddenMarkers: [...forbiddenContextMarkers, "enc1:", "enc2:"],
			})
			const inspectionReportText = JSON.stringify(await inspectionReportTool.handler({ topic_id: inspectionTopicId }))
			checkStorageSample({
				location: "MCP report",
				sample: inspectionReportText,
				forbiddenMarkers: [...allStorageMarkers, "enc1:", "enc2:"],
			})
		}
	} finally {
		// avoid carrying an embedding stub into another operation
		loadLiteLLMKeySpy.mockRestore()
		embedRetrievalQuerySpy.mockRestore()
	}
}
