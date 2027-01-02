// run alone against a new local pgvector database and its dedicated loopback WebSocket proxy

import { mock, spyOn, test } from "bun:test"
import { connectionPool, db } from "@carlnotes/db"
import { uploadProtectedFile } from "@carlnotes/db/protectedFiles"
import { chatAttachments, chatRoomAttachments } from "@carlnotes/db/schema/chat"
import { inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { deleteStoredObjects, uploadAttachment } from "@carlnotes/db/store"
import { ingestAttachment } from "@carlnotes/pipeline/attach"
import * as temporal from "@carlnotes/pipeline/temporalClient"
import { deleteTopicWithDeferredCleanup } from "@carlnotes/pipeline/topicDeletion"
import { loadTopicVideoPodcastEpisode } from "@carlnotes/pipeline/topicVideo/topicVideoInputs"
import * as analytics from "@carlnotes/server/analytics"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { eq, inArray, sql } from "drizzle-orm"
import { Hono } from "hono"
import { chatRoomRoute } from "../chat/roomRoute"
import type { AppEnv } from "../currentUser"
import { topicVideosRoute } from "../podcast/topicVideoRoutes"
import { toSignedInApp } from "../testSession"
import { topicAttachmentsRoute } from "../topic/attachments"
import { topicsRoute } from "../topic/topicsRoute"
import {
	assertNoProtectedMarkers,
	assertStorageCheck,
	checkRawStoresForProtectedText,
	checkRedisForProtectedText,
	type LocalS3Bucket,
	requireDisposableStores,
	runEncryptionJob,
	startLocalS3Bucket,
} from "./storageCanary"
import { verifyChatRoomClear, verifyChatRoomSummary } from "./storageCanaryChatRoom"
import { verifyCiphertextColumnChecks } from "./storageCanaryColumns"
import {
	verifyCaptionAccessByEpisodeSource,
	verifyInvalidFileRejection,
	verifyTopicAndInspectionToolAccess,
	verifyTopicAttachmentAccess,
} from "./storageCanaryFiles"
import { seedInspectionRetentionCases, verifyDetachedInspectionRetention } from "./storageCanaryInspections"

// synthetic values never appear in an assertion message
const storageMarkersBySource = {
	chatRoomMessage: crypto.randomUUID(),
	attachmentText: crypto.randomUUID(),
	inspectionScript: crypto.randomUUID(),
	inspectionEvidence: crypto.randomUUID(),
}
const allStorageMarkers = Object.values(storageMarkersBySource)
const privateInspectionWebVtt = `WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n${storageMarkersBySource.inspectionScript}\n`

// keep the control Team separate when clearing the chat room
const topicOwnerId = crypto.randomUUID()
const teamNonMemberId = crypto.randomUUID()
const inspectionTopicId = crypto.randomUUID()
const chatRoomTeamId = crypto.randomUUID()
const controlTeamId = crypto.randomUUID()

// use a private Inspection for the film and the deletion check
const privateInspectionId = crypto.randomUUID()
const inspectionPodcastEpisodeId = crypto.randomUUID()
const privateInspectionCaptionsKey = `episodes/${inspectionPodcastEpisodeId}/v4/attempt.vtt`

// exercise actual route authorization for each read
const storageEncryptionRoutes = new Hono<AppEnv>()
	.route("/", chatRoomRoute)
	.route("/", topicsRoute)
	.route("/", topicAttachmentsRoute)
	.route("/", topicVideosRoute)

// require a scoped playback token for the non-member
const topicOwnerApp = toSignedInApp(storageEncryptionRoutes, topicOwnerId)
const teamNonMemberApp = toSignedInApp(storageEncryptionRoutes, teamNonMemberId)
const teamChatRoomPath = `/teams/${chatRoomTeamId}/room`
const privateInspectionCaptionsPath = `/episodes/${inspectionPodcastEpisodeId}/captions.vtt`

test("stored content requires authentication and survives rotation only for authorized readers", async () => {
	requireDisposableStores(Bun.env)
	const localS3Bucket = startLocalS3Bucket()
	let canDeleteTestRecords = false
	try {
		// require a new database even when all connection settings match
		const testDatabaseState = await db.execute(
			sql`select current_database() as name, exists(select 1 from users) as occupied`,
		)
		assertStorageCheck(
			testDatabaseState.rows[0]?.name === "carlnotes_encryption_canary" && !testDatabaseState.rows[0]?.occupied,
			"isolated database",
		)
		canDeleteTestRecords = true
		Bun.env.BETTER_AUTH_SECRET = crypto.randomUUID()
		await runStorageEncryptionCanary(localS3Bucket)
	} finally {
		// remove only this run's rows, even on a failed observation
		mock.restore()
		localS3Bucket.stop()
		if (canDeleteTestRecords) {
			await db.delete(teams).where(inArray(teams.id, [chatRoomTeamId, controlTeamId]))
			await db.delete(users).where(inArray(users.id, [topicOwnerId, teamNonMemberId]))
		}

		await connectionPool.end()
	}
}, 120000)

async function runStorageEncryptionCanary(localS3Bucket: LocalS3Bucket): Promise<void> {
	// create a Team and a restricted Inspection with a real film record
	await db.insert(users).values(
		[topicOwnerId, teamNonMemberId].map((testUserId, testUserIndex) => ({
			id: testUserId,
			name: "Tester",
			email: `user${testUserIndex}@test.invalid`,
			username: `tester${testUserIndex}`,
			usernameNormalized: `tester${testUserIndex}`,
		})),
	)
	// only the owner joins the Team
	await db.insert(teams).values({ id: chatRoomTeamId, name: "Test Team" })
	await db.insert(teamMembers).values({ teamId: chatRoomTeamId, userId: topicOwnerId, role: "leader" })
	const [inspectionTopic] = await db
		.insert(topics)
		.values({
			id: inspectionTopicId,
			ownerId: topicOwnerId,
			name: "Storage encryption test",
			topicKind: "inspection",
			inspectionKind: "performance",
			visibility: "invite",
		})
		.returning()
	assertStorageCheck(inspectionTopic, "Topic")
	// seed enough messages to advance the summary cursor
	await seedInspectionVideoFixtures()
	await verifyTeamChatRoomAccess()

	// exercise the real ingestion boundary without dispatching to a shared worker
	spyOn(temporal, "startAttachmentWorkflow").mockResolvedValue(undefined)
	const attachmentBytes = new TextEncoder().encode(storageMarkersBySource.attachmentText)
	const uploadedAttachment = await ingestAttachment({
		topicId: inspectionTopicId,
		filename: "notes.txt",
		contentType: "text/plain",
		bytes: attachmentBytes,
	})
	assertStorageCheck(
		uploadedAttachment.byteSize === attachmentBytes.length && uploadedAttachment.context === "",
		"pending attachment",
	)
	await db
		.update(attachments)
		.set({ context: storageMarkersBySource.attachmentText, status: "ready" })
		.where(eq(attachments.id, uploadedAttachment.id))
	await db.insert(chatAttachments).values({
		userId: topicOwnerId,
		topicId: inspectionTopicId,
		name: "kept",
		kind: "text",
		context: storageMarkersBySource.attachmentText,
		rawText: storageMarkersBySource.attachmentText,
		status: "ready",
	})
	await uploadProtectedFile({
		objectKey: privateInspectionCaptionsKey,
		bytes: new TextEncoder().encode(privateInspectionWebVtt),
		contentType: "text/vtt",
	})
	const fileAccessTestOptions = {
		topicOwnerApp,
		teamNonMemberApp,
		topicOwnerId,
		localS3Bucket,
		inspectionTopicId,
		attachmentTextMarker: storageMarkersBySource.attachmentText,
	}
	await verifyTopicAttachmentAccess(fileAccessTestOptions)
	await verifyCaptionAccessByEpisodeSource(fileAccessTestOptions)
	const attachmentDownloadPath = `/attachments/${uploadedAttachment.id}/download`
	const controlInspectionSnapshotKey = "inspections/snapshots/7/control.tar.gz"
	await uploadAttachment(
		controlInspectionSnapshotKey,
		encryptPrivateBytes(new TextEncoder().encode(storageMarkersBySource.inspectionEvidence)),
		"application/octet-stream",
	)
	await verifyProtectedContentAccess(attachmentDownloadPath)
	await checkRawStoresForProtectedText(localS3Bucket, allStorageMarkers)

	// Postgres must reject a late plaintext writer even when it sends empty text
	await verifyCiphertextColumnChecks()
	await runEncryptionJob({
		encryptionJob: "migrate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: ["0 plaintext values encrypted", "1 orphaned Inspections cleared"],
	})
	await runEncryptionJob({
		encryptionJob: "migrate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: ["0 plaintext values encrypted", "0 orphaned Inspections cleared"],
	})

	// keep the original key readable until rotation has rewritten every protected value
	const nextEncryptionKeyEntry = `next:${Buffer.alloc(32, 7).toString("base64")}`
	Bun.env.ENCRYPTION_KEYS = `${nextEncryptionKeyEntry},${Bun.env.ENCRYPTION_KEYS}`
	await verifyProtectedContentAccess(attachmentDownloadPath)
	await runEncryptionJob({
		encryptionJob: "rotate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: ["rotatedCount: 1", "skippedCount: 0"],
	})
	// prove a second pass and all authorized reads work with the new key alone
	Bun.env.ENCRYPTION_KEYS = nextEncryptionKeyEntry
	await runEncryptionJob({
		encryptionJob: "rotate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: [
			"0 orphaned Inspections cleared",
			"0 values encrypted again",
			"rotatedCount: 0",
			"currentCount: 1",
			"skippedCount: 0",
		],
	})
	await verifyProtectedContentAccess(attachmentDownloadPath)
	await checkRawStoresForProtectedText(localS3Bucket, allStorageMarkers)

	// fail closed on both protected routes even for the owner
	const invalidFileCheckOptions = { topicOwnerApp, localS3Bucket, forbiddenMarkers: allStorageMarkers }
	await verifyInvalidFileRejection({
		...invalidFileCheckOptions,
		objectKey: uploadedAttachment.objectKey,
		protectedResourcePath: attachmentDownloadPath,
		originalFileText: storageMarkersBySource.attachmentText,
	})
	await verifyInvalidFileRejection({
		...invalidFileCheckOptions,
		objectKey: privateInspectionCaptionsKey,
		protectedResourcePath: privateInspectionCaptionsPath,
		originalFileText: privateInspectionWebVtt,
	})

	// prove the evidence was readable before deletion and absent even after decrypting the retained row
	const [liveInspection] = await db.select().from(inspections).where(eq(inspections.id, privateInspectionId))
	assertStorageCheck(liveInspection?.commitSubject === storageMarkersBySource.inspectionEvidence, "live evidence")
	const trackTopicDeletionSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	const topicDeletion = await deleteTopicWithDeferredCleanup({
		topic: inspectionTopic,
		actingUserId: topicOwnerId,
		analyticsProperties: {},
	})
	assertStorageCheck(
		topicDeletion.objectKeys.includes(uploadedAttachment.objectKey) &&
			topicDeletion.objectKeys.includes(privateInspectionCaptionsKey),
		"pending keys",
	)
	await topicDeletion.cleanUpDeletedTopic(new Set())
	assertStorageCheck(
		trackTopicDeletionSpy.mock.calls.some(([analyticsEventName]) => analyticsEventName === "topic_deleted"),
		"deletion event",
	)
	assertNoProtectedMarkers({
		checkLocation: "analytics",
		observedContent: JSON.stringify(trackTopicDeletionSpy.mock.calls),
		forbiddenMarkers: allStorageMarkers,
	})
	await checkRedisForProtectedText(allStorageMarkers)
	await deleteStoredObjects(topicDeletion.objectKeys)
	const controlInspectionSnapshot = localS3Bucket.objectsByKey.get(controlInspectionSnapshotKey)
	assertStorageCheck(
		localS3Bucket.objectsByKey.size === 1 &&
			controlInspectionSnapshot &&
			new TextDecoder().decode(decryptPrivateBytes(controlInspectionSnapshot.bytes)) ===
				storageMarkersBySource.inspectionEvidence,
		"unrelated object",
	)
	const [retainedInspection] = await db.select().from(inspections).where(eq(inspections.id, privateInspectionId))
	assertStorageCheck(
		retainedInspection &&
			retainedInspection.topicId === null &&
			retainedInspection.cost === liveInspection.cost &&
			retainedInspection.updatedAt.getTime() === liveInspection.updatedAt.getTime(),
		"retained accounting",
	)
	assertNoProtectedMarkers({
		checkLocation: "deleted Inspection",
		observedContent: JSON.stringify(retainedInspection),
		forbiddenMarkers: allStorageMarkers,
	})
	await verifyDetachedInspectionRetention({
		topicOwnerId,
		inspectionTopicId,
		inspectionEvidenceMarker: storageMarkersBySource.inspectionEvidence,
	})
	// deletion must revoke each URL the owner could previously open
	await verifyProtectedRequestDenied(topicOwnerApp, attachmentDownloadPath)
	await verifyProtectedRequestDenied(topicOwnerApp, privateInspectionCaptionsPath)
	await verifyProtectedRequestDenied(topicOwnerApp, `/topics/${inspectionTopicId}`)
	await verifyChatRoomClear({ topicOwnerApp, teamChatRoomPath, controlTeamId })
	// the billed owner's account controls the lifetime of the remaining records
	await db.delete(users).where(eq(users.id, topicOwnerId))
	const remainingInspections = await db.select().from(inspections)
	assertStorageCheck(
		remainingInspections.length === 1 &&
			remainingInspections[0]?.startedByUserId === null &&
			remainingInspections[0]?.commitSubject === "other",
		"account closure",
	)
}

async function seedInspectionVideoFixtures(): Promise<void> {
	await seedInspectionRetentionCases({
		topicOwnerId,
		teamNonMemberId,
		inspectionTopicId,
		privateInspectionId,
		inspectionEvidenceMarker: storageMarkersBySource.inspectionEvidence,
	})
	await db.insert(podcastEpisodes).values({
		id: inspectionPodcastEpisodeId,
		inspectionId: privateInspectionId,
		topicId: inspectionTopicId,
		billedUserId: topicOwnerId,
		kind: "inspection",
		status: "published",
		season: 2026,
		episodeNumber: 1,
		publishedAt: new Date(),
		title: "Test",
		audioKey: "test.mp3",
		script: {
			coldOpen: [],
			segments: [],
			signOff: [{ speaker: "host", text: storageMarkersBySource.inspectionScript }],
		},
	})
	await db.insert(topicVideos).values({
		podcastEpisodeId: inspectionPodcastEpisodeId,
		status: "ready",
		captionsKey: privateInspectionCaptionsKey,
		filmKey: "film.mp4",
	})
}

async function verifyTeamChatRoomAccess(): Promise<void> {
	await verifyChatRoomSummary({
		chatRoomTeamId,
		firstChatRoomMessage: storageMarkersBySource.chatRoomMessage,
		attachmentText: storageMarkersBySource.attachmentText,
	})
	// Team membership gates the original message
	const chatRoomResponse = await topicOwnerApp.request(teamChatRoomPath)
	assertStorageCheck(
		chatRoomResponse.ok && (await chatRoomResponse.text()).includes(storageMarkersBySource.chatRoomMessage),
		"Team member",
	)
	await verifyProtectedRequestDenied(teamNonMemberApp, teamChatRoomPath)
}

async function verifyProtectedContentAccess(attachmentDownloadPath: string): Promise<void> {
	for (const [protectedFilePath, expectedFileText] of [
		[attachmentDownloadPath, storageMarkersBySource.attachmentText],
		[privateInspectionCaptionsPath, privateInspectionWebVtt],
	] as const) {
		const ownerFileResponse = await topicOwnerApp.request(protectedFilePath)
		assertStorageCheck(
			ownerFileResponse.status === 200 &&
				ownerFileResponse.headers.get("cache-control")?.includes("no-store") &&
				(await ownerFileResponse.text()) === expectedFileText,
			`authorized ${protectedFilePath}`,
		)
		await verifyProtectedRequestDenied(teamNonMemberApp, protectedFilePath)
	}
	// check the mobile player's scoped URL against the same playback grant
	const captionHeadResponse = await topicOwnerApp.request(privateInspectionCaptionsPath, { method: "HEAD" })
	assertStorageCheck(captionHeadResponse.ok && (await captionHeadResponse.text()) === "", "caption HEAD")
	const captionMetadataResponse = await topicOwnerApp.request(privateInspectionCaptionsPath, {
		headers: { accept: "application/json" },
	})
	const captionMetadata = (await captionMetadataResponse.json()) as { captionsUrl?: string }
	assertStorageCheck(
		captionMetadata.captionsUrl &&
			new URL(captionMetadata.captionsUrl).pathname === privateInspectionCaptionsPath &&
			new URL(captionMetadata.captionsUrl).searchParams.has("play"),
		"mobile caption URL",
	)
	const captionPlaybackResponse = await teamNonMemberApp.request(captionMetadata.captionsUrl, {
		headers: { origin: "null" },
	})
	assertStorageCheck(
		captionPlaybackResponse.headers.get("access-control-allow-origin") === "null" &&
			(await captionPlaybackResponse.text()) === privateInspectionWebVtt,
		"MCP playback",
	)
	await verifyProtectedRequestDenied(topicOwnerApp, `${privateInspectionCaptionsPath}?play=expired`)
	// the renderer and the player recover the same script
	const topicVideoPodcastEpisode = await loadTopicVideoPodcastEpisode(inspectionPodcastEpisodeId)
	assertStorageCheck(
		topicVideoPodcastEpisode?.isCaptionEncryptionRequired &&
			topicVideoPodcastEpisode.script?.signOff[0]?.text === storageMarkersBySource.inspectionScript,
		"film script",
	)
	const [topicAttachment] = await db.select().from(attachments)
	const [keptChatAttachment] = await db.select().from(chatAttachments)
	const [chatRoomAttachment] = await db.select().from(chatRoomAttachments)
	// all three attachment readers must see exactly one layer of encryption
	assertStorageCheck(
		topicAttachment?.context === storageMarkersBySource.attachmentText &&
			keptChatAttachment?.context === storageMarkersBySource.attachmentText &&
			keptChatAttachment.rawText === storageMarkersBySource.attachmentText &&
			chatRoomAttachment?.context === storageMarkersBySource.attachmentText,
		"mapped contexts",
	)
	// the Inspection log contains the decrypted subject only for a reader with access to this Topic
	const ownerTopicResponse = await topicOwnerApp.request(`/topics/${inspectionTopicId}`)
	const ownerTopicPage = (await ownerTopicResponse.json()) as { inspectionLog?: { commitSubject: string | null }[] }
	assertStorageCheck(
		ownerTopicResponse.ok &&
			ownerTopicPage.inspectionLog?.some(
				(inspectionLogEntry) => inspectionLogEntry.commitSubject === storageMarkersBySource.inspectionEvidence,
			),
		"Inspection log",
	)
	assertNoProtectedMarkers({
		checkLocation: "owner page",
		observedContent: JSON.stringify(ownerTopicPage),
		forbiddenMarkers: [storageMarkersBySource.chatRoomMessage, "enc1:", "enc2:"],
	})
	await verifyProtectedRequestDenied(teamNonMemberApp, `/topics/${inspectionTopicId}`)
	// the report card and caption metadata never include the protected text
	await verifyTopicAndInspectionToolAccess({
		topicOwnerId,
		teamNonMemberId,
		inspectionTopicId,
		attachmentTextMarker: storageMarkersBySource.attachmentText,
		allStorageMarkers,
	})
	assertNoProtectedMarkers({
		checkLocation: "caption metadata",
		observedContent: JSON.stringify(captionMetadata),
		forbiddenMarkers: [...allStorageMarkers, "enc2:"],
	})
}

async function verifyProtectedRequestDenied(
	signedInReaderApp: typeof topicOwnerApp,
	protectedResourcePath: string,
): Promise<void> {
	const deniedAccessResponse = await signedInReaderApp.request(protectedResourcePath)
	assertStorageCheck([403, 404].includes(deniedAccessResponse.status), `denied ${protectedResourcePath}`)
	assertNoProtectedMarkers({
		checkLocation: "denial",
		observedContent: await deniedAccessResponse.text(),
		forbiddenMarkers: [...allStorageMarkers, "enc2:"],
	})
}
