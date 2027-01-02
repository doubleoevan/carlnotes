// the fixed settings of an inspection Topic and of the Releases Topic. the edit form, the chat, MCP and the calendar's
// schedule card refuse a change to one of them and save nothing of the edit
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { TOPIC_KIND_DEFINITIONS, type TopicSettingName } from "@carlnotes/contracts/topicKinds"
import type { ProposeTopicEditPayload, UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as authorization from "../authorization"
import { scanCalendarRoute } from "../scanCalendar/scanCalendarRoute"
import * as scheduleVersions from "../scanCalendar/scheduleVersions"
import { toSignedInApp } from "../testSession"
import { toEmptyChatTurnToolCalls } from "../tool/chatTools"
import { applyTopicEdit } from "../tool/topicEditSaves"
import { addTopicSource, removeTopicSource } from "../tool/topicSourceTools"
import { updateTopicFields } from "../tool/topicTools"
import { checkEditFormSettings, toChangedSettingNames, toFixedSettingRejection } from "./fixedTopicSettings"
import { topicsRoute } from "./topicsRoute"
import { INSPECTION_TOPIC_FIELDS } from "./topicTestFixtures"

// the Releases Topic as the database holds it, and the id of its one Source
const RELEASES_TOPIC_FIELDS = {
	id: "topic-1",
	ownerId: "owner-1",
	name: "Open Source Releases",
	prompt: "New major versions of popular packages, and what breaks.",
	frequency: "weekly",
	scheduledTime: "09:00:00",
	scheduledDayOfWeek: "monday",
	scheduledTimeZone: "UTC",
	maxTopicFindings: 20,
	visibility: "public",
	topicKind: "releases",
	inspectionKind: null,
} as const
const REGISTRIES_SOURCE_ID = "source-registries"

// each kind's refusal, and the queries that a test sent
const INSPECTION_EDIT_REFUSAL = TOPIC_KIND_DEFINITIONS.inspection.fixedSettings?.editRefusal ?? ""
const RELEASES_EDIT_REFUSAL = TOPIC_KIND_DEFINITIONS.releases.fixedSettings?.editRefusal ?? ""
let sentQueries: SentQuery[]

// a pool that returns the Topic, with the registries Source on the Releases Topic alone
function stubTopic(topic: typeof INSPECTION_TOPIC_FIELDS | typeof RELEASES_TOPIC_FIELDS): typeof topics.$inferSelect {
	// restore the pool of an earlier stub, then return the rows of the table that each query reads
	restoreConnectionPool()
	const topicRow = toTableRow(topics, topic)
	sentQueries = stubConnectionPool(({ text }) => {
		// only the Releases Topic has a Source
		if (text.includes('from "sources"')) {
			return topic.topicKind === "releases" ? [[REGISTRIES_SOURCE_ID]] : []
		}
		return text.includes('from "topics"') ? [topicRow] : []
	})
	return topic as unknown as typeof topics.$inferSelect
}

// the owner may see and edit the Topic
beforeEach(() => {
	stubTopic(RELEASES_TOPIC_FIELDS)
	spyOn(authorization, "isAllowed").mockResolvedValue(true)
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// whether a query wrote anything
function hasWriteQuery(): boolean {
	return sentQueries.some((sentQuery) => /^(insert|update|delete)\b/.test(sentQuery.text))
}

// the edit form's payload for the Topic without a change, with the changed fields of a test
function toUpdateTopicPayload(
	topic: typeof INSPECTION_TOPIC_FIELDS | typeof RELEASES_TOPIC_FIELDS,
	changedFields: Partial<UpdateTopicPayload> = {},
): UpdateTopicPayload {
	return {
		name: topic.name,
		prompt: topic.prompt,
		tags: [],
		frequency: topic.frequency,
		scheduledTime: "09:00",
		scheduledDayOfWeek: "monday",
		visibility: topic.visibility,
		maxTopicFindings: topic.maxTopicFindings,
		inviteEmails: [],
		sources: topic.topicKind === "releases" ? [{ id: REGISTRIES_SOURCE_ID }] : [],
		...changedFields,
	}
}

const NEW_RSS_SOURCE = { sourceKind: "rss", config: { url: "https://example.com/feed.xml" } } as const

test.each<[string, Partial<UpdateTopicPayload>]>([
	["a new prompt with a new name", { prompt: "Find every slow query.", name: "Shop" }],
	["another frequency", { frequency: "weekly" }],
	["other max results", { maxTopicFindings: 20 }],
	["a Source", { sources: [NEW_RSS_SOURCE] }],
	["a package", { packageSkill: { registry: "npm", name: "zod" } }],
])("the edit form's save of %s is refused on an inspection Topic", async (_changeLabel, changedFields) => {
	const inspectionTopicRow = stubTopic(INSPECTION_TOPIC_FIELDS)
	const fixedSettingRejection = await checkEditFormSettings(
		inspectionTopicRow,
		toUpdateTopicPayload(INSPECTION_TOPIC_FIELDS, changedFields),
	)
	expect(fixedSettingRejection).toEqual({ status: "fixedSetting", refusalText: INSPECTION_EDIT_REFUSAL })
})

test.each<[string, Partial<UpdateTopicPayload>]>([
	["another visibility", { visibility: "invite" }],
	["another frequency with a new name", { frequency: "daily", name: "Releases" }],
	["another findings limit", { maxTopicFindings: 10 }],
	["one more Source", { sources: [{ id: REGISTRIES_SOURCE_ID }, NEW_RSS_SOURCE] }],
	["another Source in place of the registries", { sources: [NEW_RSS_SOURCE] }],
	["no Source", { sources: [] }],
	["a package", { packageSkill: { registry: "npm", name: "zod" } }],
])("the edit form's save of %s is refused on the Releases Topic", async (_changeLabel, changedFields) => {
	const releasesTopicRow = stubTopic(RELEASES_TOPIC_FIELDS)
	const fixedSettingRejection = await checkEditFormSettings(
		releasesTopicRow,
		toUpdateTopicPayload(RELEASES_TOPIC_FIELDS, changedFields),
	)
	expect(fixedSettingRejection).toEqual({ status: "fixedSetting", refusalText: RELEASES_EDIT_REFUSAL })
})

test("the edit form's save passes every other change, and any change on a kind without fixed settings", async () => {
	// a name, tags, a time, and on the Releases Topic a description
	const openSettingChanges: Partial<UpdateTopicPayload> = {
		name: "Renamed",
		tags: ["npm"],
		scheduledTime: "10:00",
		scheduledDayOfWeek: "friday",
	}
	const inspectionTopicPayload = toUpdateTopicPayload(INSPECTION_TOPIC_FIELDS, {
		...openSettingChanges,
		visibility: "invite",
	})
	expect(await checkEditFormSettings(stubTopic(INSPECTION_TOPIC_FIELDS), inspectionTopicPayload)).toBeNull()
	const releasesTopicPayload = toUpdateTopicPayload(RELEASES_TOPIC_FIELDS, {
		...openSettingChanges,
		prompt: "New majors.",
	})
	expect(await checkEditFormSettings(stubTopic(RELEASES_TOPIC_FIELDS), releasesTopicPayload)).toBeNull()

	// an ordinary Topic and a Skill
	for (const topicKind of ["topic", "skill"] as const) {
		const openSettingsTopic = { ...stubTopic(RELEASES_TOPIC_FIELDS), topicKind }
		const openSettingsPayload = toUpdateTopicPayload(RELEASES_TOPIC_FIELDS, {
			visibility: "invite",
			frequency: "daily",
			sources: [NEW_RSS_SOURCE],
		})
		expect(await checkEditFormSettings(openSettingsTopic, openSettingsPayload)).toBeNull()
	}
})

test("the api's update of a fixed setting is a conflict with the kind's text and writes nothing", async () => {
	const updateTopicResponse = await toSignedInApp(topicsRoute, `owner-${crypto.randomUUID()}`).request(
		"/topics/topic-1",
		{
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(toUpdateTopicPayload(RELEASES_TOPIC_FIELDS, { frequency: "daily", name: "Releases" })),
		},
	)
	expect([updateTopicResponse.status, await updateTopicResponse.json()]).toEqual([
		409,
		{ error: RELEASES_EDIT_REFUSAL },
	])
	expect(hasWriteQuery()).toBe(false)
})

test("the chat's settings and Source tools refuse a fixed setting of the Releases Topic and write nothing", async () => {
	const toolOptions = { userId: "owner-1", topicId: "topic-1" }
	const fixedSettingRejection = { status: "fixedSetting", refusalText: RELEASES_EDIT_REFUSAL } as const
	for (const topicFields of [{ visibility: "invite" }, { frequency: "daily" }, { maxTopicFindings: 10 }] as const) {
		expect(await updateTopicFields({ ...toolOptions, topicFields, promptVersionOrigin: "chat" })).toEqual(
			fixedSettingRejection,
		)
	}

	// a Source added and the registries removed
	const addSourceOptions = { sourceOption: "rss", value: "https://example.com/feed.xml", origin: "chat" } as const
	expect(await addTopicSource({ ...toolOptions, ...addSourceOptions })).toEqual(fixedSettingRejection)
	expect(await removeTopicSource({ ...toolOptions, sourceId: REGISTRIES_SOURCE_ID, origin: "mcp" })).toEqual(
		fixedSettingRejection,
	)
	expect(hasWriteQuery()).toBe(false)
})

test("an agreed edit that names a fixed setting saves none of its other changes", async () => {
	const chatTurnToolCalls = toEmptyChatTurnToolCalls()
	const topicEdit = { prompt: "New majors.", name: "Releases", frequency: "daily" } as const
	const topicEditToolCalls = await applyTopicEdit(
		{ userId: "owner-1", topicId: "topic-1", origin: "chat", toolCalls: chatTurnToolCalls },
		topicEdit,
	)

	// one call that says why, one line for the toast, and no write
	expect(topicEditToolCalls).toEqual([
		{ toolName: "updateTopicFields", input: topicEdit, output: `${RELEASES_EDIT_REFUSAL} Nothing was saved.` },
	])
	expect(chatTurnToolCalls.topicSaves).toEqual([])
	expect(chatTurnToolCalls.topicSaveRejections).toEqual([`Carl couldn't save the settings. ${RELEASES_EDIT_REFUSAL}`])
	expect(hasWriteQuery()).toBe(false)
})

test("the calendar's schedule card saves another day and refuses another frequency on the Releases Topic", async () => {
	spyOn(scheduleVersions, "authorizeScheduleEdit").mockResolvedValue(null)
	const sendScheduleRequest = (changedScheduleFields: Record<string, unknown>): Promise<Response> =>
		Promise.resolve(
			toSignedInApp(scanCalendarRoute, `owner-${crypto.randomUUID()}`).request("/topics/topic-1/schedule", {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					frequency: "weekly",
					scheduledTime: "09:00",
					scheduledDayOfWeek: "monday",
					scheduledTimeZone: "UTC",
					scheduleVersion: 0,
					...changedScheduleFields,
				}),
			}),
		)

	// another frequency is refused with the kind's text and writes nothing
	const refusedScheduleResponse = await sendScheduleRequest({ frequency: "daily" })
	expect([refusedScheduleResponse.status, await refusedScheduleResponse.json()]).toEqual([
		409,
		{ error: RELEASES_EDIT_REFUSAL },
	])
	expect(hasWriteQuery()).toBe(false)

	// another day reaches the schedule's writer
	await sendScheduleRequest({ scheduledDayOfWeek: "friday" })
	expect(sentQueries.some(({ text, values }) => text.startsWith('update "topics"') && values.includes("friday"))).toBe(
		true,
	)
})

test("a tool's edit names its settings, and added or removed Sources count as the Sources", () => {
	const topicEditCases: [ProposeTopicEditPayload, TopicSettingName[]][] = [
		[{ name: "Shop", tags: undefined }, ["name"]],
		[{ addSources: [], removeSourceIds: [] }, []],
		[{ removeSourceIds: ["source-1"] }, ["sources"]],
		[{ frequency: "daily", addSources: [{ sourceOption: "webSearch", value: "" }] }, ["frequency", "sources"]],
	]
	for (const [topicEdit, settingNames] of topicEditCases) {
		expect(toChangedSettingNames(topicEdit)).toEqual(settingNames)
	}
})

test("an inspection Topic takes a new name, visibility, time, day and tags from a tool and refuses the rest", () => {
	const openSettingNames = ["name", "visibility", "scheduledTime", "scheduledDayOfWeek", "tags"] as const
	expect(toFixedSettingRejection(INSPECTION_TOPIC_FIELDS, openSettingNames)).toBeNull()
	const fixedSettingNames = [
		"prompt",
		"frequency",
		"scheduledWeekOfMonth",
		"scheduledTimeZone",
		"maxTopicFindings",
		"isPodcastEnabled",
		"isPodcastCommentsEnabled",
		"sources",
	] as const
	for (const settingName of fixedSettingNames) {
		expect(toFixedSettingRejection(INSPECTION_TOPIC_FIELDS, ["name", settingName])?.refusalText).toBe(
			INSPECTION_EDIT_REFUSAL,
		)
	}
})
