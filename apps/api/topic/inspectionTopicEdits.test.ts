// an inspection Topic's refusals: the api's update, the chat's prompt, settings, and Source tools, the podcast switch,
// a chapter's rating, a Comment's share with the podcast, and a manual Scan each refuse a change to what code sets and
// write nothing. a rename with new tags passes, and Personal sources leave every inspection Topic out
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { SECURITY_VISIBILITY_REFUSAL } from "@carlnotes/contracts/inspections"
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
	checkInspectionTopicEdit,
	INSPECTION_PODCAST_EPISODE_RATING_REFUSAL,
	INSPECTION_TOPIC_EDIT_REFUSAL,
	INSPECTION_TOPIC_SCAN_REFUSAL,
	isInspectionTopicSettingsEdit,
	isInspectionTopicUpdateChange,
	isVisibilityLockedByPause,
	REPOSITORY_UNAVAILABLE_VISIBILITY_REFUSAL,
} from "./inspectionTopicEdits"
import { scansRoute } from "./scans"
import { topicsRoute } from "./topicsRoute"

// an inspection Topic as the database holds it, and its owner, one of their own for each test's rate limit window
const INSPECTION_TOPIC = {
	id: "topic-1",
	ownerId: "owner-1",
	name: "acme/shop Performance",
	prompt: "A Performance inspection of the GitHub repository acme/shop.",
	frequency: "daily",
	maxTopicFindings: 10,
	visibility: "private",
	inspectionKind: "performance",
} as const
let ownerId: string

// the queries each test sent
let sentQueries: SentQuery[]

// a pool that returns the Topic, of the kind a test asks, and its Inspection Repository's pause
function stubInspectionRepositoryPause(
	pauseReason: "archived" | "unavailable" | null,
	visibility = "public",
	inspectionKind: "performance" | "security" = "performance",
): void {
	restoreConnectionPool()
	const topicRow = toTableRow(topics, { ...INSPECTION_TOPIC, ownerId, inspectionKind })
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
		name: INSPECTION_TOPIC.name,
		prompt: INSPECTION_TOPIC.prompt,
		tags: [],
		frequency: INSPECTION_TOPIC.frequency,
		scheduledTime: "09:00",
		scheduledDayOfWeek: "monday",
		visibility: INSPECTION_TOPIC.visibility,
		maxTopicFindings: INSPECTION_TOPIC.maxTopicFindings,
		inviteEmails: [],
		sources: [],
		...changes,
	}
}

test("the edit form's update refuses a new prompt, frequency, max results, or Source, and passes a rename", () => {
	// each change that code sets
	const refusedChanges: Partial<UpdateTopicPayload>[] = [
		{ prompt: "Find every slow query.", name: "Shop" },
		{ frequency: "weekly" },
		{ maxTopicFindings: 25 },
		{ sources: [{ sourceKind: "rss", config: { url: "https://example.com/feed.xml" } }] as never },
	]
	for (const refusedChange of refusedChanges) {
		expect(isInspectionTopicUpdateChange(INSPECTION_TOPIC, toUpdatePayload(refusedChange))).toBe(true)
	}

	// a rename with new tags, and any change to a Topic that is not an inspection Topic
	expect(isInspectionTopicUpdateChange(INSPECTION_TOPIC, toUpdatePayload({ name: "Shop", tags: ["perf"] }))).toBe(false)
	const scanTopic = { ...INSPECTION_TOPIC, inspectionKind: null }
	expect(isInspectionTopicUpdateChange(scanTopic, toUpdatePayload({ prompt: "Anything" }))).toBe(false)
})

test("the api's update of a new prompt is refused with its reason and writes nothing", async () => {
	const response = await toSignedInApp(topicsRoute, ownerId).request("/topics/topic-1", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(toUpdatePayload({ prompt: "Find every slow query.", name: "Shop" })),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: INSPECTION_TOPIC_EDIT_REFUSAL }])
	expect(hasWritten()).toBe(false)
})

test("the chat's prompt, settings, and Source tools refuse an inspection Topic and write nothing", async () => {
	// the prompt, the frequency, and the max results
	const toolOptions = { userId: ownerId, topicId: "topic-1" }
	const refusal = { status: "inspectionTopic" } as const
	expect(await updateTopicPrompt({ ...toolOptions, prompt: "Find every slow query.", origin: "chat" })).toEqual(refusal)
	for (const topicFields of [{ frequency: "weekly" }, { maxTopicFindings: 25 }] as const) {
		expect(await updateTopicFields({ ...toolOptions, topicFields, promptVersionOrigin: "chat" })).toEqual(refusal)
	}

	// a Source added and one removed
	const addSourceOptions = { sourceOption: "rss", value: "https://example.com/feed.xml", origin: "chat" } as const
	expect(await addTopicSource({ ...toolOptions, ...addSourceOptions })).toEqual(refusal)
	expect(await removeTopicSource({ ...toolOptions, sourceId: "source-1", origin: "mcp" })).toEqual(refusal)

	// nothing was written, and Carl and the MCP tools say why
	expect(hasWritten()).toBe(false)
	expect(toRejectionText("inspectionTopic")).toBe(INSPECTION_TOPIC_EDIT_REFUSAL)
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
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC, "invite")).toBe(true)
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC, "private")).toBe(false)
	expect(hasWritten()).toBe(false)
})

test("a private repository allows invitations after access returns and always refuses public visibility", async () => {
	stubInspectionRepositoryPause(null, "private")
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC, "invite")).toBe(false)
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC, "private")).toBe(false)
	expect(await isVisibilityLockedByPause(INSPECTION_TOPIC, "public")).toBe(true)
})

test("an archived pause and a cleared pause let the owner change the visibility again", async () => {
	for (const pauseReason of ["archived", null] as const) {
		stubInspectionRepositoryPause(pauseReason)
		expect(await isVisibilityLockedByPause(INSPECTION_TOPIC, "public")).toBe(false)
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
	const securityTopic = { ...INSPECTION_TOPIC, inspectionKind: "security" } as const
	for (const topicVisibility of ["private", "invite", undefined] as const) {
		expect(await checkInspectionTopicEdit(securityTopic, topicVisibility, false)).toBeNull()
	}
	stubInspectionRepositoryPause(null)
	expect(await checkInspectionTopicEdit(INSPECTION_TOPIC, "public", false)).toBeNull()
})

test("the settings tool passes a name, visibility, scheduled time and day, and tags and refuses any other field", () => {
	expect(isInspectionTopicSettingsEdit(INSPECTION_TOPIC, { name: "Shop", tags: ["perf"], visibility: "public" })).toBe(
		false,
	)
	expect(
		isInspectionTopicSettingsEdit(INSPECTION_TOPIC, { scheduledTime: "10:00", scheduledDayOfWeek: "friday" }),
	).toBe(false)
	expect(isInspectionTopicSettingsEdit(INSPECTION_TOPIC, { name: "Shop", isPodcastEnabled: false })).toBe(true)
	expect(isInspectionTopicSettingsEdit({ inspectionKind: null }, { isPodcastEnabled: false })).toBe(false)
})

test("the podcast switch of an inspection Topic is refused, because its podcast is always on", async () => {
	const response = await toSignedInApp(podcastEpisodesRoute, ownerId).request("/topics/topic-1/podcast", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ isPodcastEnabled: false }),
	})
	expect([response.status, await response.json()]).toEqual([409, { error: INSPECTION_TOPIC_EDIT_REFUSAL }])
	expect(hasWritten()).toBe(false)
})

test("a chapter of an inspection podcast episode takes no rating, even from a user who may rate", async () => {
	// the podcast episode's Topic is the inspection Topic, whose findings the owner may rate
	restoreConnectionPool()
	const topicRow = toTableRow(topics, { ...INSPECTION_TOPIC, ownerId })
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
	// visibility, team, name, and inspection kind
	restoreConnectionPool()
	const commentRow = toTableRow(comments, { id: "comment-1", topicId: "topic-1", authorUserId: ownerId, body: "Hi" })
	sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "comments"')) {
			return [commentRow]
		}
		return text.includes('from "topics"') ? [["topic-1", ownerId, "private", null, "acme/shop", "performance"]] : []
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

test("Personal sources file into no inspection Topic", () => {
	const { sql } = db.select({ id: topics.id }).from(topics).where(toPersonalSourcesTopicFilter("user-1")).toSQL()
	expect(sql).toContain('and "topics"."inspection_kind" is null)')
})
