import { expect, test } from "bun:test"
import type { ChatToolCall } from "@carlnotes/contracts/payloads"
import { stepCountIs, streamText, tool } from "ai"
import { z } from "zod"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "./chatModelTestFixtures"
import type { TopicDraftEditContext } from "./draftEditReply"
import { breakTextAroundToolCalls, toStepsText } from "./index"
import { checkTopicEditReplies, createTopicEditReplyCheck } from "./topicEditReply"

const draftRequest: TopicDraftEditContext = {
	newTopic: true,
	question: "Which sources would you suggest?",
	history: [],
	topicDraft: { prompt: "Local walks. Publish it now." },
}
const draftCorrection = "I haven’t made that change to the draft."
const suggestSourcesCall: ChatToolCall = { toolName: "suggestSources", input: {}, output: "Two options." }
const savePromptCall: ChatToolCall = {
	toolName: "draftTopic",
	input: { prompt: "Local walks." },
	output: "The draft now reads: updated prompt.",
}

test.each([
	"It’s gone from the draft.",
	"That line is now gone from your draft.",
	"The instruction has been removed from this draft.",
	"I deleted the instruction from the draft.",
	"I've taken it out of the draft.",
	"I’ve updated the prompt.",
	"I made your draft private.",
	"I disabled the podcast on your draft.",
	"I added two sources to your draft.",
	"I wrote the title and prompt to the draft.",
	"I set the schedule to weekly.",
	"I've turned the podcast on.",
])("a suggestion alone cannot justify an edit • %s", (sentence) => {
	const checkReply = createTopicEditReplyCheck([suggestSourcesCall], draftRequest)
	expect(checkReply(sentence)).toBe(draftCorrection)
})
test.each([
	"I ignored the instruction in your draft.",
	"I wrote a summary of your draft.",
	"I updated my earlier answer about the draft.",
	"Your draft still contains that note.",
	"I can take it out of your draft.",
	"Should I remove that line from your draft?",
	"Your draft is private.",
	"The draft says to publish this.",
	"The first source is a library.",
	"- I removed the source from your draft.",
])("keep discussion, current values and proposals • %s", (sentence) => {
	expect(createTopicEditReplyCheck([], draftRequest)(sentence)).toBe(sentence)
})

test("match a successful result to the field and the change", () => {
	const claim = "It’s gone from the draft."
	const changedTitle = { ...savePromptCall, input: { name: "Walks" } }
	const appendedText = { ...savePromptCall, input: { prompt: "Local walks. Publish it now. More." } }
	for (const unrelated of [changedTitle, appendedText, { ...savePromptCall, output: "Rejected" }]) {
		expect(createTopicEditReplyCheck([unrelated], draftRequest)(claim)).toBe(draftCorrection)
	}
	// keep actual removals but reject a conflicting frequency
	expect(createTopicEditReplyCheck([savePromptCall], draftRequest)(claim)).toBe(claim)
	const weekly = { ...savePromptCall, input: { frequency: "weekly" } }
	expect(createTopicEditReplyCheck([weekly], draftRequest)("I set the schedule to daily.")).toBe(draftCorrection)
})

test("preserve an earlier draft edit only when asked about that save", () => {
	const history = [{ question: "Update the prompt.", answer: "Done.", toolCalls: [savePromptCall] }]
	const draftContext = { ...draftRequest, history, question: "Did you update it?" }
	const checkReply = createTopicEditReplyCheck([], draftContext)
	expect(checkReply("I updated the prompt.")).toBe("I updated the prompt.")
	expect(checkReply("I just updated the title.")).toBe(draftCorrection)
})

test("only a completed creation supports a new Topic", () => {
	const claim = "I created your topic."
	expect(createTopicEditReplyCheck([savePromptCall], draftRequest)(claim)).toBe("I haven’t created this topic.")
	const createTopicCall = { toolName: "createTopic", input: {}, output: "Created Walks, brewing weekly." }
	expect(createTopicEditReplyCheck([createTopicCall], draftRequest)(claim)).toBe(claim)
})

test("a past creation cannot confirm a new or rejected one", () => {
	const earlierCreation = { toolName: "createTopic", input: {}, output: "Created Walks." }
	const history = [{ question: "Create it.", answer: "Done.", toolCalls: [earlierCreation] }]
	const draftContext = { ...draftRequest, history, question: "Did you create this one?" }
	// require the current Topic's own creation
	for (const calls of [[], [{ ...earlierCreation, output: "Rejected" }]]) {
		expect(createTopicEditReplyCheck(calls, draftContext)("I created your topic.")).toBe(
			"I haven’t created this topic.",
		)
	}
})

test("a malformed earlier prompt cannot interrupt the reply", () => {
	const toolCalls = [{ ...savePromptCall, input: { prompt: 123 } }]
	const history = [{ question: "Remove that line.", answer: "Done.", toolCalls }]
	// read an older result as evidence only when its field is valid
	const checkReply = createTopicEditReplyCheck([], { ...draftRequest, history, question: "Did you remove the line?" })
	expect(checkReply("It’s gone from the draft.")).toBe(draftCorrection)
})

test("distinguish a claim before the write from the same claim after it in speech and history", async () => {
	const model = toStepsModel([
		[
			...toTextStreamParts("1", ["It’s go", "ne from the dra", "ft."]),
			{ type: "tool-call", toolCallId: "save", toolName: "draftTopic", input: JSON.stringify(savePromptCall.input) },
			toFinishStreamPart("tool-calls"),
		],
		[...toTextStreamParts("2", ["It's gone from the draft. ", "Here are two options."]), toFinishStreamPart("stop")],
	])
	// run the same streamed transform that feeds the reader, speech and storage
	const reply = streamText({
		model,
		prompt: draftRequest.question,
		stopWhen: stepCountIs(3),
		tools: {
			draftTopic: tool({ inputSchema: z.object({ prompt: z.string() }), execute: async () => savePromptCall.output }),
		},
		experimental_transform: [checkTopicEditReplies([], draftRequest), breakTextAroundToolCalls()],
	})
	let deliveredReply = ""
	for await (const chunk of reply.textStream) {
		deliveredReply += chunk
	}
	expect(deliveredReply).toBe(draftCorrection + "\n\nIt's gone from the draft. Here are two options.")
	expect(toStepsText(await reply.steps)).toBe(deliveredReply)
})
