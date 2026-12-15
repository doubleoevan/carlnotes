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
	assertCanary,
	checkCanaryCache,
	checkStorageSample,
	requireDisposableStores,
	runStorageJob,
	startCanaryBucket,
} from "./storageCanary"
import { verifyChatRoomClear, verifyChatRoomSummary } from "./storageCanaryChatRoom"
import { verifyCaptionAccess, verifyToolAccess, verifyUploadAccess } from "./storageCanaryFiles"
import { seedCanaryInspections, verifyCanaryInspections } from "./storageCanaryInspections"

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
const storageCanaryRoutes = new Hono<AppEnv>()
	.route("/", chatRoomRoute)
	.route("/", topicsRoute)
	.route("/", topicAttachmentsRoute)
	.route("/", topicVideosRoute)

// require a scoped playback token for the non-member
const topicOwnerApp = toSignedInApp(storageCanaryRoutes, topicOwnerId)
const teamNonMemberApp = toSignedInApp(storageCanaryRoutes, teamNonMemberId)
const teamChatRoomPath = `/teams/${chatRoomTeamId}/room`
const privateInspectionCaptionsPath = `/episodes/${inspectionPodcastEpisodeId}/captions.vtt`

test("stored content survives conversion and rotation only for authorized readers", async () => {
	requireDisposableStores(Bun.env)
	const canaryBucket = startCanaryBucket()
	let canCleanUpCanary = false
	try {
		// require a new database even when all connection settings match
		const canaryDatabaseState = await db.execute(
			sql`select current_database() as name, exists(select 1 from users) as occupied`,
		)
		assertCanary(
			canaryDatabaseState.rows[0]?.name === "carlnotes_encryption_canary" && !canaryDatabaseState.rows[0]?.occupied,
			"isolated database",
		)
		canCleanUpCanary = true
		Bun.env.BETTER_AUTH_SECRET = crypto.randomUUID()
		await runStorageCanary(canaryBucket)
	} finally {
		// remove only this run's rows, even on a failed observation
		mock.restore()
		canaryBucket.stop()
		if (canCleanUpCanary) {
			await db.delete(teams).where(inArray(teams.id, [chatRoomTeamId, controlTeamId]))
			await db.delete(users).where(inArray(users.id, [topicOwnerId, teamNonMemberId]))
		}

		await connectionPool.end()
	}
}, 120000)

async function runStorageCanary(canaryBucket: ReturnType<typeof startCanaryBucket>): Promise<void> {
	// create a Team and a restricted Inspection with a real film record
	await db.insert(users).values(
		[topicOwnerId, teamNonMemberId].map((canaryUserId, index) => ({
			id: canaryUserId,
			name: "Tester",
			email: `user${index}@test.invalid`,
			username: `tester${index}`,
			usernameNormalized: `tester${index}`,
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
			name: "Canary",
			inspectionKind: "performance",
			visibility: "invite",
		})
		.returning()
	assertCanary(inspectionTopic, "Topic")
	// seed enough messages to advance the summary cursor
	await seedInspectionsAndTopicVideo()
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
	assertCanary(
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
	const canaryFileAccessOptions = {
		topicOwnerApp,
		teamNonMemberApp,
		topicOwnerId,
		canaryBucket,
		inspectionTopicId,
		attachmentTextMarker: storageMarkersBySource.attachmentText,
	}
	await verifyUploadAccess(canaryFileAccessOptions)
	await verifyCaptionAccess(canaryFileAccessOptions)
	const attachmentDownloadPath = `/attachments/${uploadedAttachment.id}/download`
	const controlInspectionSnapshotKey = "inspections/snapshots/7/control.tar.gz"
	await uploadAttachment(
		controlInspectionSnapshotKey,
		encryptPrivateBytes(new TextEncoder().encode(storageMarkersBySource.inspectionEvidence)),
		"application/octet-stream",
	)
	await verifyCanaryReads(attachmentDownloadPath)
	await checkStoredContent(canaryBucket)

	// simulate the old build writing both original objects and all five text columns
	await uploadAttachment(uploadedAttachment.objectKey, attachmentBytes, "text/plain")
	await uploadAttachment(privateInspectionCaptionsKey, new TextEncoder().encode(privateInspectionWebVtt), "text/vtt")
	await db.execute(sql`update attachments set context=${storageMarkersBySource.attachmentText}`)
	await db.execute(
		sql`update chat_attachments set context=${storageMarkersBySource.attachmentText},raw_text=${storageMarkersBySource.attachmentText}`,
	)
	await db.execute(sql`update room_attachments set context=${storageMarkersBySource.attachmentText}`)
	await db.execute(sql`update room_summaries set summary=${storageMarkersBySource.chatRoomMessage}`)
	// a second migration must leave the converted data alone
	await verifyCanaryReads(attachmentDownloadPath)
	await runStorageJob({
		job: "migrate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: ["5 plaintext values encrypted", "1 orphaned Inspections cleared"],
	})
	await runStorageJob({
		job: "migrate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: ["0 plaintext values encrypted", "0 orphaned Inspections cleared"],
	})

	// a late legacy insert still receives the SQL default before the second release
	await db.execute(sql`update attachments set context=default`)
	const [legacyAttachment] = await db.select().from(attachments)
	assertCanary(legacyAttachment?.context === "", "legacy default")
	await db.execute(sql`update attachments set context=${storageMarkersBySource.attachmentText}`)
	// keep the original key while the new one becomes current
	Bun.env.ENCRYPTION_KEYS = `next:${Buffer.alloc(32, 7).toString("base64")},${Bun.env.ENCRYPTION_KEYS}`
	await runStorageJob({
		job: "rotate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: ["rotatedCount: 1", "skippedCount: 0"],
	})
	await runStorageJob({
		job: "rotate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: [
			"0 orphaned Inspections cleared",
			"0 values encrypted again",
			"rotatedCount: 0",
			"currentCount: 1",
			"skippedCount: 0",
		],
	})
	await verifyCanaryReads(attachmentDownloadPath)
	await checkStoredContent(canaryBucket)

	// authentication failure must block both serving the file and declaring rotation complete
	const storedAttachmentVersion = canaryBucket.files.get(uploadedAttachment.objectKey)
	assertCanary(storedAttachmentVersion, "file version")
	const damagedAttachmentBytes = storedAttachmentVersion.bytes.slice()
	damagedAttachmentBytes[damagedAttachmentBytes.length - 1] = (damagedAttachmentBytes.at(-1) ?? 0) ^ 1
	canaryBucket.files.set(uploadedAttachment.objectKey, { ...storedAttachmentVersion, bytes: damagedAttachmentBytes })
	// the API must reject a damaged tag without sending file data
	const downloadErrorLogSpy = spyOn(console, "error").mockImplementation(() => {})
	const damagedAttachmentResponse = await topicOwnerApp.request(attachmentDownloadPath)
	assertCanary(damagedAttachmentResponse.status >= 400, "damaged file response")
	checkStorageSample({
		location: "damaged file",
		sample: await damagedAttachmentResponse.text(),
		forbiddenMarkers: [...allStorageMarkers, "enc2:"],
	})
	assertCanary(downloadErrorLogSpy.mock.calls.length > 0, "damaged file diagnostics")
	checkStorageSample({
		location: "download diagnostics",
		sample: Bun.inspect(downloadErrorLogSpy.mock.calls),
		forbiddenMarkers: allStorageMarkers,
	})
	downloadErrorLogSpy.mockRestore()
	// a failed authentication must also block key retirement
	await runStorageJob({
		job: "rotate",
		forbiddenMarkers: allStorageMarkers,
		expectedProgressLines: [],
		shouldJobFail: true,
	})
	canaryBucket.files.set(uploadedAttachment.objectKey, storedAttachmentVersion)

	// prove the evidence was readable before deletion and absent even after decrypting the retained row
	const [liveInspection] = await db.select().from(inspections).where(eq(inspections.id, privateInspectionId))
	assertCanary(liveInspection?.commitSubject === storageMarkersBySource.inspectionEvidence, "live evidence")
	const trackTopicDeletionSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	const topicDeletion = await deleteTopicWithDeferredCleanup({
		topic: inspectionTopic,
		actingUserId: topicOwnerId,
		analyticsProperties: {},
	})
	assertCanary(
		topicDeletion.objectKeys.includes(uploadedAttachment.objectKey) &&
			topicDeletion.objectKeys.includes(privateInspectionCaptionsKey),
		"pending keys",
	)
	await topicDeletion.cleanUpDeletedTopic(new Set())
	assertCanary(
		trackTopicDeletionSpy.mock.calls.some(([event]) => event === "topic_deleted"),
		"deletion event",
	)
	checkStorageSample({
		location: "analytics",
		sample: JSON.stringify(trackTopicDeletionSpy.mock.calls),
		forbiddenMarkers: allStorageMarkers,
	})
	await checkCanaryCache(allStorageMarkers)
	await deleteStoredObjects(topicDeletion.objectKeys)
	const controlInspectionSnapshot = canaryBucket.files.get(controlInspectionSnapshotKey)
	assertCanary(
		canaryBucket.files.size === 1 &&
			controlInspectionSnapshot &&
			new TextDecoder().decode(decryptPrivateBytes(controlInspectionSnapshot.bytes)) ===
				storageMarkersBySource.inspectionEvidence,
		"unrelated object",
	)
	const [retainedInspection] = await db.select().from(inspections).where(eq(inspections.id, privateInspectionId))
	assertCanary(
		retainedInspection &&
			retainedInspection.topicId === null &&
			retainedInspection.cost === liveInspection.cost &&
			retainedInspection.updatedAt.getTime() === liveInspection.updatedAt.getTime(),
		"retained accounting",
	)
	checkStorageSample({
		location: "deleted Inspection",
		sample: JSON.stringify(retainedInspection),
		forbiddenMarkers: allStorageMarkers,
	})
	await verifyCanaryInspections({
		topicOwnerId,
		inspectionTopicId,
		inspectionEvidenceMarker: storageMarkersBySource.inspectionEvidence,
	})
	// deletion must revoke each URL the owner could previously open
	await verifyCanaryRequestDenied(topicOwnerApp, attachmentDownloadPath)
	await verifyCanaryRequestDenied(topicOwnerApp, privateInspectionCaptionsPath)
	await verifyCanaryRequestDenied(topicOwnerApp, `/topics/${inspectionTopicId}`)
	await verifyChatRoomClear({ topicOwnerApp, teamChatRoomPath, controlTeamId })
	// the billed owner's account controls the lifetime of the remaining records
	await db.delete(users).where(eq(users.id, topicOwnerId))
	const remainingInspections = await db.select().from(inspections)
	assertCanary(
		remainingInspections.length === 1 &&
			remainingInspections[0]?.startedByUserId === null &&
			remainingInspections[0]?.commitSubject === "other",
		"account closure",
	)
}

async function seedInspectionsAndTopicVideo(): Promise<void> {
	await seedCanaryInspections({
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
		ownerId: topicOwnerId,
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
	assertCanary(
		chatRoomResponse.ok && (await chatRoomResponse.text()).includes(storageMarkersBySource.chatRoomMessage),
		"Team member",
	)
	await verifyCanaryRequestDenied(teamNonMemberApp, teamChatRoomPath)
}

async function verifyCanaryReads(attachmentDownloadPath: string): Promise<void> {
	for (const [filePath, expectedFileText] of [
		[attachmentDownloadPath, storageMarkersBySource.attachmentText],
		[privateInspectionCaptionsPath, privateInspectionWebVtt],
	] as const) {
		const ownerFileResponse = await topicOwnerApp.request(filePath)
		assertCanary(
			ownerFileResponse.status === 200 &&
				ownerFileResponse.headers.get("cache-control")?.includes("no-store") &&
				(await ownerFileResponse.text()) === expectedFileText,
			`authorized ${filePath}`,
		)
		await verifyCanaryRequestDenied(teamNonMemberApp, filePath)
	}
	// check the mobile player's scoped URL against the same playback grant
	const captionHeadResponse = await topicOwnerApp.request(privateInspectionCaptionsPath, { method: "HEAD" })
	assertCanary(captionHeadResponse.ok && (await captionHeadResponse.text()) === "", "caption HEAD")
	const captionMetadataResponse = await topicOwnerApp.request(privateInspectionCaptionsPath, {
		headers: { accept: "application/json" },
	})
	const captionMetadata = (await captionMetadataResponse.json()) as { captionsUrl?: string }
	assertCanary(
		captionMetadata.captionsUrl &&
			new URL(captionMetadata.captionsUrl).pathname === privateInspectionCaptionsPath &&
			new URL(captionMetadata.captionsUrl).searchParams.has("play"),
		"mobile caption URL",
	)
	const captionPlaybackResponse = await teamNonMemberApp.request(captionMetadata.captionsUrl, {
		headers: { origin: "null" },
	})
	assertCanary(
		captionPlaybackResponse.headers.get("access-control-allow-origin") === "null" &&
			(await captionPlaybackResponse.text()) === privateInspectionWebVtt,
		"MCP playback",
	)
	await verifyCanaryRequestDenied(topicOwnerApp, `${privateInspectionCaptionsPath}?play=expired`)
	// the renderer and the player recover the same script
	const topicVideoPodcastEpisode = await loadTopicVideoPodcastEpisode(inspectionPodcastEpisodeId)
	assertCanary(
		topicVideoPodcastEpisode?.isCaptionEncryptionRequired &&
			topicVideoPodcastEpisode.script?.signOff[0]?.text === storageMarkersBySource.inspectionScript,
		"film script",
	)
	const [topicAttachment] = await db.select().from(attachments)
	const [keptChatAttachment] = await db.select().from(chatAttachments)
	const [chatRoomAttachment] = await db.select().from(chatRoomAttachments)
	// all three attachment readers must see exactly one layer of encryption
	assertCanary(
		topicAttachment?.context === storageMarkersBySource.attachmentText &&
			keptChatAttachment?.context === storageMarkersBySource.attachmentText &&
			keptChatAttachment.rawText === storageMarkersBySource.attachmentText &&
			chatRoomAttachment?.context === storageMarkersBySource.attachmentText,
		"mapped contexts",
	)
	// the Audit log contains the decrypted subject only for a reader with access to this Topic
	const ownerTopicResponse = await topicOwnerApp.request(`/topics/${inspectionTopicId}`)
	const ownerTopicPage = (await ownerTopicResponse.json()) as { inspectionLog?: { commitSubject: string | null }[] }
	assertCanary(
		ownerTopicResponse.ok &&
			ownerTopicPage.inspectionLog?.some((entry) => entry.commitSubject === storageMarkersBySource.inspectionEvidence),
		"Audit log",
	)
	checkStorageSample({
		location: "owner page",
		sample: JSON.stringify(ownerTopicPage),
		forbiddenMarkers: [storageMarkersBySource.chatRoomMessage, "enc1:", "enc2:"],
	})
	await verifyCanaryRequestDenied(teamNonMemberApp, `/topics/${inspectionTopicId}`)
	// the report card and caption metadata never include the protected text
	await verifyToolAccess({
		topicOwnerId,
		teamNonMemberId,
		inspectionTopicId,
		attachmentTextMarker: storageMarkersBySource.attachmentText,
		allStorageMarkers,
	})
	checkStorageSample({
		location: "caption metadata",
		sample: JSON.stringify(captionMetadata),
		forbiddenMarkers: [...allStorageMarkers, "enc2:"],
	})
}

async function verifyCanaryRequestDenied(signedInApp: typeof topicOwnerApp, requestPath: string): Promise<void> {
	const deniedResponse = await signedInApp.request(requestPath)
	assertCanary([403, 404].includes(deniedResponse.status), `denied ${requestPath}`)
	checkStorageSample({
		location: "denial",
		sample: await deniedResponse.text(),
		forbiddenMarkers: [...allStorageMarkers, "enc2:"],
	})
}

async function checkStoredContent(canaryBucket: ReturnType<typeof startCanaryBucket>): Promise<void> {
	// scan raw rows across all application tables, including derived columns and search vectors
	const applicationTables = await db.execute<{ name: string }>(
		sql`select tablename as name from pg_tables where schemaname=current_schema()`,
	)
	assertCanary(
		applicationTables.rows.some(({ name: tableName }) => tableName === "attachments"),
		"database catalog",
	)
	for (const { name: tableName } of applicationTables.rows) {
		const rawTableRows = await db.execute(sql`select row_to_json(r)::text as value from ${sql.identifier(tableName)} r`)
		checkStorageSample({
			location: `Postgres ${tableName}`,
			sample: JSON.stringify(rawTableRows.rows),
			forbiddenMarkers: allStorageMarkers,
		})
	}
	// check index definitions and the application cache separately from table data
	const databaseIndexes = await db.execute(sql`select indexdef from pg_indexes where schemaname=current_schema()`)
	assertCanary(databaseIndexes.rows.length > 0, "indexes")
	checkStorageSample({
		location: "index definitions",
		sample: JSON.stringify(databaseIndexes.rows),
		forbiddenMarkers: allStorageMarkers,
	})
	await checkCanaryCache(allStorageMarkers)
	// a bucket can disclose content through names as well as bytes
	assertCanary(canaryBucket.files.size >= 2, "R2 objects")
	for (const [objectKey, storedFile] of canaryBucket.files) {
		checkStorageSample({ location: "R2 key", sample: objectKey, forbiddenMarkers: allStorageMarkers })
		checkStorageSample({ location: "R2 file", sample: storedFile.bytes, forbiddenMarkers: allStorageMarkers })
	}
}
