// what an inspection Topic refuses without a write: a change to a fixed setting or to a visibility it can't have, a
// chapter's rating, a Comment's share with the podcast and a manual Scan. Personal sources leave the Topic out
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { SECURITY_VISIBILITY_REFUSAL } from "@carlnotes/contracts/inspections"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { comments } from "@carlnotes/db/schema/social"
import { topics } from "@carlnotes/db/schema/topics"
import { toPersonalSourcesTopicFilter } from "@carlnotes/db/topicPermissions"
import * as scan from "@carlnotes/pipeline/scan"
import * as authorization from "../authorization"
import { podcastEpisodesRoute } from "../podcast/podcastEpisodes"
import { commentsRoute } from "../social/commentsRoute"
import { toSignedInApp } from "../testSession"
import { toRejectionText, toUpdateTopicFieldsText } from "../tool/chatTools"
import { addTopicSource, removeTopicSource } from "../tool/topicSourceTools"
import { updateTopicFields, updateTopicPrompt } from "../tool/topicTools"
import * as findingPermissions from "./findingPermissions"
import {
	checkInspectionVisibility,
	INSPECTION_PODCAST_EPISODE_RATING_REFUSAL,
	INSPECTION_TOPIC_SCAN_REFUSAL,
	isVisibilityLockedByPause,
	REPOSITORY_UNAVAILABLE_VISIBILITY_REFUSAL,
} from "./inspectionTopicEdits"
import { scansRoute } from "./scans"
import { topicsRoute } from "./topicsRoute"
import { INSPECTION_TOPIC_FIELDS } from "./topicTestFixtures"

// the Topic's owner, a new one for each test because the rate limit counts the requests of each user
let ownerId: string

// the refusal of an edit that changes a fixed setting of an inspection Topic
const INSPECTION_EDIT_REFUSAL = TOPIC_KIND_DEFINITIONS.inspection.fixedSettings?.editRefusal ?? ""

// the queries each test sent
let sentQueries: SentQuery[]

// a pool that returns the Topic, of the kind a test asks, and its Inspection Repository's pause
function stubInspectionRepositoryPause(
	pauseReason: "archived" | "unavailable" | null,
	visibility = "public",
	inspectionKind: "performance" | "security" = "performance",
): void {
	restoreConnectionPool()
	const topicRow = toTableRow(topics, { ...INSPECTION_TOPIC_FIELDS, ownerId, inspectionKind })
	sentQueries = stubConnectionPool(({ text }) => {
		// the pause, then the Topic
		if (text.includes('from "topic_repositories"')) {
			return [[pauseReason, visibility]]
		}
		return text.includes('from "topics"') ? [topicRow] : []
	})
}

// the owner may see and edit the Topic, whose Inspection Repository is not paused
beforeEach(() => {
	ownerId = `owner-${crypto.randomUUID()}`
	stubInspectionRepositoryPause(null)
	spyOn(authorization, "isAllowed").mockResolvedValue(true)
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// whether a query wrote anything
function hasWritten(): boolean {
	return sentQueries.some((sentQuery) => /^(insert|update|delete)\b/.test(sentQuery.text))
}

// the edit form's update, as the form sends it for the Topic as it stands
function toUpdatePayload(changes: Partial<UpdateTopicPayload>): UpdateTopicPayload {
	return {
		name: INSPECTION_TOPIC_FIELDS.name,
		prompt: INSPECTION_TOPIC_FIELDS.prompt,
		tags: [],
		frequency: INSPECTION_TOPIC_FIELDS.frequency,
		scheduledTime: "09:00",
		scheduledDayOfWeek: "monday",
		visibility: INSPECTION_TOPIC_FIELDS.visibility,
		maxTopicFindings: INSPECTION_TOPIC_FIELDS.maxTopicFindings,
		inviteEmails: [],
		sources: [],
		...changes,
	}
}

test("the api's update of a new prompt is refused with its reason and writes nothing", async () => {
	const response = await toSignedInApp(topicsRoute, ownerId).request("/topics/topic-1", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(toUpdatePayload({ prompt: "Find every slow query.", name: "Shop" })),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: INSPECTION_EDIT_REFUSAL }])
	expect(hasWritten()).toBe(false)
})

test("the chat's prompt, settings, and Source tools refuse an inspection Topic and write nothing", async () => {
	// the prompt, the frequency, and the max results
	const toolOptions = { userId: ownerId, topicId: "topic-1" }
	const fixedSettingRejection = { status: "fixedSetting", refusalText: INSPECTION_EDIT_REFUSAL } as const
	expect(await updateTopicPrompt({ ...toolOptions, prompt: "Find every slow query.", origin: "chat" })).toEqual(
		fixedSettingRejection,
	)
	for (const topicFields of [{ frequency: "weekly" }, { maxTopicFindings: 25 }] as const) {
		expect(await updateTopicFields({ ...toolOptions, topicFields, promptVersionOrigin: "chat" })).toEqual(
			fixedSettingRejection,
		)
	}

	// a Source added and one removed
	const addSourceOptions = { sourceOption: "rss", value: "https://example.com/feed.xml", origin: "chat" } as const
	expect(await addTopicSource({ ...toolOptions, ...addSourceOptions })).toEqual(fixedSettingRejection)
	expect(await removeTopicSource({ ...toolOptions, sourceId: "source-1", origin: "mcp" })).toEqual(
		fixedSettingRejection,
	)

	// nothing was written, and Carl and the MCP tools say why
	expect(hasWritten()).toBe(false)
	expect(toRejectionText(fixedSettingRejection)).toBe(INSPECTION_EDIT_REFUSAL)
})

test("a visibility change during an unavailable pause is refused in the api's update and the settings tool", async () => {
	// the api's update, which writes nothing
	stubInspectionRepositoryPause("unavailable")
	const response = await toSignedInApp(topicsRoute, ownerId).request("/topics/topic-1", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(toUpdatePayload({ visibility: "public" })),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: REPOSITORY_UNAVAILABLE_VISIBILITY_REFUSAL }])

	// the settings tool that edit_topic and the chat call, and a rename that keeps the visibility
	const topicFields = { visibility: "public" } as const
	const toolOptions = { userId: ownerId, topicId: "topic-1", promptVersionOrigin: "chat" } as const
	expect(await updateTopicFields({ ...toolOptions, topicFields })).toEqual({ status: "repositoryUnavailable" })
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC_FIELDS, "invite")).toBe(true)
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC_FIELDS, "private")).toBe(false)
	expect(hasWritten()).toBe(false)
})

test("a private repository allows invitations after access returns and always refuses public visibility", async () => {
	stubInspectionRepositoryPause(null, "private")
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC_FIELDS, "invite")).toBe(false)
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC_FIELDS, "private")).toBe(false)
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC_FIELDS, "public")).toBe(true)
})

test("an archived pause and a cleared pause let the owner change the visibility again", async () => {
	for (const pauseReason of ["archived", null] as const) {
		stubInspectionRepositoryPause(pauseReason)
		expect(await isVisibilityLockedByPause(INSPECTION_TOPIC_FIELDS, "public")).toBe(false)
	}
})

test("a Security Topic is refused public visibility on every edit path and keeps its visibility", async () => {
	// the api's update from the edit form, which an admin's edit also passes through
	stubInspectionRepositoryPause(null, "public", "security")
	const response = await toSignedInApp(topicsRoute, ownerId).request("/topics/topic-1", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(toUpdatePayload({ visibility: "public" })),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: SECURITY_VISIBILITY_REFUSAL }])

	// the settings tool that edit_topic, the chat, and the room's proposals call, and the words each returns
	const toolOptions = { userId: ownerId, topicId: "topic-1", promptVersionOrigin: "chat" } as const
	const fieldsResult = await updateTopicFields({ ...toolOptions, topicFields: { visibility: "public" } })
	expect(fieldsResult).toEqual({ status: "securityVisibility" })
	expect(toUpdateTopicFieldsText({ status: "securityVisibility" })).toBe(SECURITY_VISIBILITY_REFUSAL)
	expect(hasWritten()).toBe(false)

	// private and invite only pass, and another kind keeps its public choice
	const securityTopic = { ...INSPECTION_TOPIC_FIELDS, inspectionKind: "security" } as const
	for (const topicVisibility of ["private", "invite", undefined] as const) {
		expect(await checkInspectionVisibility(securityTopic, topicVisibility)).toBeNull()
	}
	stubInspectionRepositoryPause(null)
	expect(await checkInspectionVisibility(INSPECTION_TOPIC_FIELDS, "public")).toBeNull()
})

test("the podcast switch of an inspection Topic is refused, because its podcast is always on", async () => {
	const response = await toSignedInApp(podcastEpisodesRoute, ownerId).request("/topics/topic-1/podcast", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ isPodcastEnabled: false }),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: INSPECTION_EDIT_REFUSAL }])
	expect(hasWritten()).toBe(false)
})

test("a chapter of an inspection podcast episode takes no rating, even from a user who may rate", async () => {
	// the podcast episode's Topic is the inspection Topic, whose findings the owner may rate
	restoreConnectionPool()
	const topicRow = toTableRow(topics, { ...INSPECTION_TOPIC_FIELDS, ownerId })
	sentQueries = stubConnectionPool(({ text }) => (text.includes('from "episodes"') ? [topicRow] : []))
	spyOn(findingPermissions, "canRateTopic").mockResolvedValue(true)

	// the rating is refused with its reason, and no chapter is written
	const response = await toSignedInApp(podcastEpisodesRoute, ownerId).request("/episodes/episode-1/chapters/1/rating", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ rating: "up" }),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: INSPECTION_PODCAST_EPISODE_RATING_REFUSAL }])
	expect(hasWritten()).toBe(false)
})

test("a Comment on an inspection Topic is never shared with the podcast, even by its owner", async () => {
	// the owner's Comment on the inspection Topic, and the Topic in the social target's columns: its id, owner,
	// visibility, team, kind, and name
	restoreConnectionPool()
	const commentRow = toTableRow(comments, { id: "comment-1", topicId: "topic-1", authorUserId: ownerId, body: "Hi" })
	sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "comments"')) {
			return [commentRow]
		}
		return text.includes('from "topics"') ? [["topic-1", ownerId, "private", null, "inspection", "acme/shop"]] : []
	})

	// the share reads as missing, and nothing is written
	const response = await toSignedInApp(commentsRoute, ownerId).request("/comments/comment-1/share", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ isSharedWithPodcast: true }),
	})
	expect(response.status).toBe(404)
	expect(hasWritten()).toBe(false)
})

test("a manual Scan of an inspection Topic is refused with its reason and starts nothing", async () => {
	// the owner may scan the Topic, which is an inspection Topic
	spyOn(authorization, "loadManualScanAuthorization").mockResolvedValue({
		status: "allowed",
		remainingScans: 2,
		isOverage: false,
	})
	const startTopicScanSpy = spyOn(scan, "startTopicScan")

	// the web's and the app's route
	const response = await toSignedInApp(scansRoute, ownerId).request("/topics/topic-1/scan", { method: "POST" })
	expect([response.status, await response.json()]).toEqual([409, { error: INSPECTION_TOPIC_SCAN_REFUSAL }])
	expect(startTopicScanSpy).not.toHaveBeenCalled()
	expect(hasWritten()).toBe(false)
})

test("Personal sources file into no inspection Topic and not into the Releases Topic", () => {
	const personalSourcesTopicsQuery = db.select({ id: topics.id }).from(topics)
	const { sql, params } = personalSourcesTopicsQuery.where(toPersonalSourcesTopicFilter("user-1")).toSQL()
	expect(sql).toMatch(/and "topics"\."topic_kind" in \([$\d, ]+\)\)$/)
	expect(params.slice(-2)).toEqual(["topic", "skill"])
})
