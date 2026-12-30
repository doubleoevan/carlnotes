// new-topic chat tool tests for the tool list, the draft writes, the default team, the tool text, and a monthly create
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { EMPTY_TOPIC_DRAFT, type TopicDraft, topicDraftPayload } from "@carlnotes/contracts/topicPayloads"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { TEST_ANALYTICS_PROPERTIES } from "../analyticsTestFixtures"
import * as createTopicModule from "../topic/createTopic"
import { toEmptyChatTurnToolCalls } from "./chatTools"
import {
	toCreateTopicReason,
	toCreateTopicText,
	toNewTopicChatTools,
	toProposeNewTopicTool,
	toSuggestionsText,
	toTopicDraftOnDefaultTeam,
} from "./newTopicChatTools"
import { createTopicFromDraft } from "./topicDraftTools"

// every spy goes back after each test
afterEach(() => {
	mock.restore()
})

// the new-topic chat's saving tools are draftTopic alone: no tool creates the topic, and the suggestion tool is bound
// apart from them
test("the new-topic chat offers draftTopic and no create tool, without the suggestion tool", () => {
	const topicDraft: TopicDraft = { ...EMPTY_TOPIC_DRAFT }
	const newTopicTools = toNewTopicChatTools({
		userId: "user-1",
		toolCalls: toEmptyChatTurnToolCalls(),
		topicDraft,
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
	})
	expect(Object.keys(newTopicTools)).toEqual(["draftTopic"])
})

test("propose the settled draft before the final read-back and wait for approval", () => {
	const proposalDescription = toProposeNewTopicTool().description
	expect(proposalDescription).toContain("before reading")
	expect(proposalDescription).toContain("next message agrees")
})

// a public or invite draft starts on the default team, another led team replaces it, and a private draft has none
test("draftTopic puts a public or invite draft on the default team unless it names another", async () => {
	const toolCalls = toEmptyChatTurnToolCalls()
	const topicDraft: TopicDraft = { ...EMPTY_TOPIC_DRAFT }
	const defaultTeam = { teamId: "team-1", name: "Hoopers" }
	const newTopicTools = toNewTopicChatTools({
		userId: "user-1",
		toolCalls,
		topicDraft,
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		defaultTeam,
	})
	const toolCallOptions = { toolCallId: "call-1", messages: [], context: undefined }

	// an invite draft goes on the default team, and a team the user names replaces it
	await newTopicTools.draftTopic?.execute?.({ name: "Hoops", visibility: "invite" }, toolCallOptions)
	expect(topicDraft.team).toEqual(defaultTeam)
	await newTopicTools.draftTopic?.execute?.({ team: { teamId: "team-2", name: "Ballers" } }, toolCallOptions)
	expect(topicDraft.team).toEqual({ teamId: "team-2", name: "Ballers" })

	// a private draft goes on no team
	await newTopicTools.draftTopic?.execute?.({ visibility: "private" }, toolCallOptions)
	expect(topicDraft.team).toBeNull()
})

// a user who leads no team gets a public draft on no team
test("toTopicDraftOnDefaultTeam leaves a draft on no team for a user who leads none", () => {
	const topicDraft: TopicDraft = { ...EMPTY_TOPIC_DRAFT, visibility: "public" }
	expect(toTopicDraftOnDefaultTeam(topicDraft, null).team).toBeNull()
})

// draftTopic writes the named fields alone, and an empty value clears a field as the description promises
test("draftTopic writes the named fields, leaves the rest, and clears on an empty value", async () => {
	const toolCalls = toEmptyChatTurnToolCalls()
	const topicDraft: TopicDraft = {
		...EMPTY_TOPIC_DRAFT,
		prompt: "Runs after work",
		sources: [{ sourceOption: "reddit", value: "Sourdough" }],
	}
	const newTopicTools = toNewTopicChatTools({
		userId: "user-1",
		toolCalls,
		topicDraft,
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
	})
	// keep the draft receipt separate from a proposal to create the Topic
	const draftWriteResult = await newTopicTools.draftTopic?.execute?.(
		{ name: "Hoops", visibility: "public" },
		{ toolCallId: "call-1", messages: [], context: undefined },
	)
	expect(draftWriteResult).toStartWith("The draft now reads:")
	expect(draftWriteResult).toContain("Creation approval is unavailable until proposeNewTopic returns.")
	// verify the write preserves every unmentioned choice
	expect(topicDraft).toEqual({
		...EMPTY_TOPIC_DRAFT,
		name: "Hoops",
		prompt: "Runs after work",
		visibility: "public",
		sources: [{ sourceOption: "reddit", value: "Sourdough" }],
		isPodcastEnabled: true,
	})
	expect(toolCalls.topicDraft).toEqual(topicDraft)
	expect(toolCalls.count).toBe(1)

	// an empty list clears the sources the call before it left standing
	await newTopicTools.draftTopic?.execute?.({ sources: [] }, { toolCallId: "call-2", messages: [], context: undefined })
	expect(topicDraft.sources).toEqual([])
})

// a new topic draft's podcast starts on, Carl can turn it off, and an instance with no speech model has no podcast
test("draftTopic starts the podcast on, keeps it off once named, and leaves it out with no speech model", async () => {
	const restoreEnvSettings = saveEnvSettings(["PODCAST_SPEECH_MODEL"])
	try {
		// a new-topic chat on an instance with the default speech model
		delete Bun.env.PODCAST_SPEECH_MODEL
		const toolCalls = toEmptyChatTurnToolCalls()
		const topicDraft: TopicDraft = { ...EMPTY_TOPIC_DRAFT }
		const newTopicTools = toNewTopicChatTools({
			userId: "user-1",
			toolCalls,
			topicDraft,
			analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		})
		const toolCallOptions = { toolCallId: "call-1", messages: [], context: undefined }

		// name the podcast off, then write another field
		await newTopicTools.draftTopic?.execute?.({ isPodcastEnabled: false }, toolCallOptions)
		expect(topicDraft.isPodcastEnabled).toBe(false)
		await newTopicTools.draftTopic?.execute?.({ name: "Hoops" }, toolCallOptions)
		expect(topicDraft.isPodcastEnabled).toBe(false)

		// with the speech model set empty, a draft has no podcast setting
		Bun.env.PODCAST_SPEECH_MODEL = ""
		const draftWithoutPodcast: TopicDraft = { ...EMPTY_TOPIC_DRAFT }
		const toolsWithoutPodcast = toNewTopicChatTools({
			userId: "user-1",
			toolCalls,
			topicDraft: draftWithoutPodcast,
			analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		})
		await toolsWithoutPodcast.draftTopic?.execute?.({ name: "Hoops" }, toolCallOptions)
		expect(draftWithoutPodcast.isPodcastEnabled).toBeUndefined()
	} finally {
		// put the setting back as the environment had it
		restoreEnvSettings()
	}
})

// the create and suggestion text is plain words
test("the create and suggestion text is plain words", () => {
	// the created text names the topic and its stored schedule
	const created = {
		status: "created",
		topicId: "topic-1",
		name: "Hoops",
		scheduleLabel: "Weekly on Wednesday at 9:00 AM UTC",
	} as const
	expect(toCreateTopicText({ ...created, teamName: null, addTeamRejection: null })).toContain(
		"Created Hoops, brewing Weekly on Wednesday at 9:00 AM UTC.",
	)
	expect(toCreateTopicText({ ...created, teamName: "Notes of Carl", addTeamRejection: null })).toContain(
		"It is on Notes of Carl",
	)
	expect(toCreateTopicText({ status: "incomplete" })).toContain("title and a prompt")
	expect(toCreateTopicText({ status: "inviteeRejected", email: "a@b.co" })).toContain("a@b.co")
	expect(toSuggestionsText({ status: "ok", sources: [{ sourceOption: "reddit", value: "r/hoops" }] })).toContain(
		"- reddit r/hoops",
	)
	expect(toSuggestionsText({ status: "limit" })).toContain("used up")
})

// a rejected create toasts what stopped it, in the reader's own terms
test("a rejected create names what stopped it", () => {
	expect(toCreateTopicReason({ status: "quota" })).toBe("Your plan holds all the topics it allows.")
	expect(toCreateTopicReason({ status: "inviteeRejected", email: "a@b.co" })).toBe("a@b.co doesn't take invites.")
	expect(toCreateTopicReason({ status: "limit", limit: 10 })).toBe("That's more than the 10 sources a topic can have.")
})

// a monthly Topic from a tool stores its week, its day, its time, and its time zone, and the result reads the schedule
test("a monthly topic draft creates a monthly topic in its zone and reads its schedule back", async () => {
	const createTopicSpy = spyOn(createTopicModule, "createTopic").mockResolvedValue({
		status: "created",
		id: "topic-1",
		team: null,
	} as never)
	const topicDraft = topicDraftPayload.parse({
		name: "Hoops",
		prompt: "Runs after work",
		frequency: "monthly",
		scheduledWeekOfMonth: "last",
		scheduledDayOfWeek: "friday",
		scheduledTime: "14:00",
		scheduledTimeZone: "America/Los_Angeles",
	})
	const createTopicFromDraftResult = await createTopicFromDraft({
		userId: "user-1",
		topicDraft,
		origin: "mcp",
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
	})

	// the create path is sent the whole schedule, and the result reads it as the schedule sentence
	expect(createTopicSpy.mock.calls[0]?.[1]).toMatchObject({
		frequency: "monthly",
		scheduledWeekOfMonth: "last",
		scheduledDayOfWeek: "friday",
		scheduledTime: "14:00",
		scheduledTimeZone: "America/Los_Angeles",
	})
	expect(toCreateTopicText(createTopicFromDraftResult)).toContain("Monthly on the last Friday at 2:00 PM PT")
})

// a biweekly Topic from a tool stores its day, its time, and its time zone, and the result reads every 2 weeks
test("a biweekly topic draft creates a biweekly topic and reads its schedule back", async () => {
	const createTopicSpy = spyOn(createTopicModule, "createTopic").mockResolvedValue({
		status: "created",
		id: "topic-1",
		team: null,
	} as never)
	const topicDraft = topicDraftPayload.parse({
		name: "Hoops",
		prompt: "Runs after work",
		frequency: "biweekly",
		scheduledDayOfWeek: "monday",
		scheduledTime: "09:00",
		scheduledTimeZone: "America/Los_Angeles",
	})
	const createTopicFromDraftResult = await createTopicFromDraft({
		userId: "user-1",
		topicDraft,
		origin: "mcp",
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
	})
	expect(createTopicSpy.mock.calls[0]?.[1]).toMatchObject({ frequency: "biweekly", scheduledDayOfWeek: "monday" })
	expect(toCreateTopicText(createTopicFromDraftResult)).toContain("Every 2 weeks on Monday at 9:00 AM PT")
})
