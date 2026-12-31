import { expect, test } from "bun:test"
import { streamText, tool } from "ai"
import { z } from "zod"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "./chatModelTestFixtures"
import { breakTextAroundToolCalls, toStepsText, toTopicEditPreviewChoice } from "./index"
import { checkTopicEditReplies, createTopicEditReplyCheck } from "./topicEditReply"

const editRequest: Parameters<typeof createTopicEditReplyCheck>[1] = {
	question: "Switch my topic to daily.",
	history: [],
	topicSettings: { frequency: "weekly", visibility: "invite" },
}
const noChangesMessage = "I didn’t save any changes to this topic."

test.each([
	"I've already set the brew to daily for you.",
	"I’ve **updated** the prompt.",
	"I switched it to public.",
	"I just added a feed.",
	"I added a feed to this topic.",
	"I've moved this topic to the team.",
	"I renamed the topic.",
	"I changed the schedule and saved it.",
	"The topic is now private.",
	"Saved.",
])("a preview cannot support a completed edit • %s", (text) => {
	expect(
		createTopicEditReplyCheck([{ toolName: "proposeTopicEdit", input: {}, output: "Preview" }], editRequest)(text),
	).toBe(noChangesMessage)
})

test.each([
	"I didn't change anything.",
	"I would add that source if you agree.",
	"I've set up a preview for you.",
	"The author added a second source.",
	"It brews daily.",
	"The schedule is set to weekly.",
	"Once the change is applied, it will run weekly.",
	"The train now runs through Vienna.",
	"The feed was not removed.",
	"The paper says the team made a lighter frame.",
	"I've added a comparison below.",
])("preserve ordinary discussion • %s", (text) => {
	expect(createTopicEditReplyCheck([], editRequest)(text)).toBe(text)
})

test("a cancelled preview supports a cancellation, never a save", () => {
	const checkEditReply = createTopicEditReplyCheck(
		[{ toolName: "cancelTopicEdit", input: {}, output: "Cancelled" }],
		editRequest,
	)
	expect(checkEditReply("Done.")).toBe("Done.")
	expect(checkEditReply("I saved your changes.")).toBe(noChangesMessage)
})

test("use the exact server results for a mixed save, never the claimed setting", () => {
	const checkEditReply = createTopicEditReplyCheck(
		[
			{ toolName: "updateTopicPrompt", input: {}, output: "Saved the new prompt." },
			{ toolName: "removeSource", input: {}, output: "That is the last source." },
		],
		editRequest,
	)
	expect(checkEditReply("I've removed your feed.")).toBe("Saved the new prompt. That is the last source.")
})

test("check a split claim before streaming it or storing the reply", async () => {
	const replyModel = toStepsModel([
		[
			...toTextStreamParts("1", ["No problem. I", "’ve al", "ready set the ", "brew to daily. ", "Keep the preview?"]),
			toFinishStreamPart("stop"),
		],
	])
	const reply = streamText({
		model: replyModel,
		prompt: "What does the file say?",
		experimental_transform: [checkTopicEditReplies([], editRequest), breakTextAroundToolCalls()],
	})
	let deliveredReply = ""
	for await (const delta of reply.textStream) {
		deliveredReply += delta
	}
	// compare what reaches speech with the stored steps
	expect(deliveredReply).toBe(`No problem. ${noChangesMessage} Keep the preview?`)
	expect(toStepsText(await reply.steps)).toBe(deliveredReply)
})

test("a refusal cannot be turned into a successful save or a link", () => {
	const checkEditReply = createTopicEditReplyCheck(
		[{ toolName: "addSource", input: {}, output: "Rejected [label](url)." }],
		editRequest,
	)
	expect(checkEditReply("I added the source. It's saved.")).toBe("Rejected \\[label\\](url).")
})

test("streamed claims match a complete reply at every token boundary", () => {
	const reply = "Here is my take. I have already updated the settings.\n\nWhat next?"
	for (let splitPosition = 0; splitPosition < reply.length; splitPosition++) {
		const checkEditReply = createTopicEditReplyCheck([], editRequest)
		expect(checkEditReply(reply.slice(0, splitPosition), false) + checkEditReply(reply.slice(splitPosition))).toBe(
			`Here is my take. ${noChangesMessage}\n\nWhat next?`,
		)
	}
})

test("a preview can explain the proposed change without announcing completion", () => {
	const checkEditReply = createTopicEditReplyCheck([], editRequest)
	expect(checkEditReply("Done — the card shows another source. Want me to save it?")).toBe(
		`${noChangesMessage} The card shows another source. Want me to save it?`,
	)
	expect(checkEditReply("Done — I've removed the feed.")).toBe(noChangesMessage)
})

test("a Source removal does not share the address or trigger a link preview", () => {
	const checkEditReply = createTopicEditReplyCheck(
		[{ toolName: "removeSource", input: {}, output: "Removed HTTPS://example.test/feed?scope=private." }],
		editRequest,
	)
	expect(checkEditReply("I removed your source.")).toBe("Removed that link.")
})

test("stream a list, a paragraph and an unspaced sentence before the turn finishes", () => {
	const checkEditReply = createTopicEditReplyCheck([], editRequest)
	expect(checkEditReply("- First fact\n-", false)).toBe("")
	expect(checkEditReply(" Second fact\n", false)).toBe("- First fact")
	expect(checkEditReply("\n続きです。", false)).toBe("\n- Second fact\n\n続きです。")
	expect(checkEditReply("I've already\n", false)).toBe("")
	expect(checkEditReply("changed the schedule.")).toBe(noChangesMessage)
})

test.each([
	"GitHub's API rate limit was raised to 5,000 requests an hour.",
	"The Hono team was moved to a new company last month.",
	"That was removed in Hono 5, so use app.route instead.",
	"The visibility setting was removed in Next.js 16.",
	"- Added a public feed API",
	"In that release: removed the old settings page.",
	"The feed was updated this morning with three new findings.",
	"This topic was created in March.",
	"The topic is scheduled weekly on Fridays.",
	"Two sources were added by Dana last week.",
	"I moved on to the next finding.",
	"I updated my earlier answer to include the feed.",
	"The source has been removed.",
	"The tags were changed.",
	"I've updated the settings in the example.",
	"I changed the settings for GitHub.",
	"I updated the prompt on another product.",
	"I removed a source from the bibliography.",
	"I added a feed to the example.",
	"I added a source to the bibliography.",
	"I moved the topic to the second paragraph.",
	"I applied the changes.",
	"I updated my settings.",
	"I changed the settings.",
	"I changed the schedule for Dana.",
	"I switched it to public.",
	"Done.",
	"Saved.",
	"All set — the card shows another source. Want me to save it?",
	"I added the public feed API to the example.",
	"Your topic is now weekly.",
	"Yes, I changed it to weekly.",
])("keep a report or an unrelated answer verbatim • %s", (text) => {
	const question = "What changed in that release?"
	const checkEditReply = createTopicEditReplyCheck([], { ...editRequest, question })
	const checkDraftReply = createTopicEditReplyCheck([], { newTopic: true, history: [], question })
	expect(checkEditReply(text)).toBe(text)
	expect(checkDraftReply(text)).toBe(text)
})

test("use a preview for direct edit requests and preserve questions and access checks", () => {
	const availableChatTools = { proposeTopicEdit: tool({ inputSchema: z.object({}), execute: async () => "Preview" }) }
	const request = (chatQuestion: string, replyStepNumber = 0): ReturnType<typeof toTopicEditPreviewChoice> =>
		toTopicEditPreviewChoice({ chatQuestion, availableChatTools, replyStepNumber })
	for (const question of [
		"Please remove the dairy feed, it stopped updating.",
		"Could this topic scan weekly instead of monthly?",
		"Switch my schedule to daily.",
	]) {
		expect(request(question)?.toolName).toBe("proposeTopicEdit")
		expect(request(question, 1)).toBeUndefined()
		expect(
			toTopicEditPreviewChoice({ chatQuestion: question, availableChatTools: {}, replyStepNumber: 0 }),
		).toBeUndefined()
	}
	// Leave ambiguous and conditional actions to the writer.
	for (const question of [
		"Can this brew daily?",
		"Remove the dairy feed if it is broken.",
		"Which source should I drop?",
		"Can this scan weekly instead of leaving it alone?",
	]) {
		expect(request(question)).toBeUndefined()
	}
})

test("an old preview cannot prove a save while answering an unrelated question", () => {
	const history = [
		{
			question: "Change the limit.",
			answer: "Save this?",
			toolCalls: [{ toolName: "proposeTopicEdit", input: { maxTopicFindings: 12 }, output: "Preview" }],
		},
	]
	const context = { ...editRequest, question: "What did the source say?", history }
	const check = createTopicEditReplyCheck([], context)

	// Block the fresh save only with the unresolved preview and preserve surrounding material.
	expect(check("The report covers a storm. The limit change is saved now, as requested.")).toBe(
		`The report covers a storm. ${noChangesMessage}`,
	)
	for (const text of [
		"The upstream change was saved in April.",
		"The limit was removed.",
		"The limit change is saved now in Hono.",
		"- The change is now saved.",
	]) {
		expect(check(text)).toBe(text)
	}
	expect(createTopicEditReplyCheck([], editRequest)("The change is now saved.")).toBe("The change is now saved.")
})

test("a previous save can answer a follow-up even if the setting changed again", () => {
	const history = [
		{
			question: "Yes, please.",
			answer: "Changed to weekly.",
			toolCalls: [
				{ toolName: "updateTopicFields", input: { frequency: "weekly" }, output: "Saved the settings for Garden." },
			],
		},
	]
	const checkEditReply = createTopicEditReplyCheck([], {
		question: "Did you save it?",
		history,
		topicSettings: { frequency: "monthly", visibility: "public" },
	})
	expect(checkEditReply("Yes, I changed it to weekly.")).toBe("Yes, I changed it to weekly.")
	expect(checkEditReply("Yes, I changed the schedule to weekly.")).toBe("Yes, I changed the schedule to weekly.")
})

test("short confirmations require an edit request from the reader", () => {
	for (const text of ["Done.", "Saved."]) {
		expect(createTopicEditReplyCheck([], editRequest)(text)).toBe(noChangesMessage)
		expect(createTopicEditReplyCheck([], { ...editRequest, question: "What does the attachment say?" })(text)).toBe(
			text,
		)
	}
})

test("a claim of a new setting must disagree with the current Topic to be corrected", () => {
	const checkEditReply = createTopicEditReplyCheck([], editRequest)
	expect(checkEditReply("Your topic is now weekly.")).toBe("Your topic is now weekly.")
	expect(checkEditReply("Your topic is now daily.")).toBe(noChangesMessage)
	expect(createTopicEditReplyCheck([], editRequest)("I've switched your topic to daily.")).toBe(noChangesMessage)
	expect(createTopicEditReplyCheck([], editRequest)("I switched this topic from weekly to daily.")).toBe(
		noChangesMessage,
	)
})

test("keep list items intact at every split, including first-person release notes", () => {
	for (const reply of [
		"Two updates:\n- Removed the source\n- Updated the settings",
		"Release notes:\n- I added a feed. I changed the schedule.\n- Saved.",
		"1. I changed the schedule.\n2. I updated your prompt.",
		"- Done.",
		"• Saved the prompt.",
		"- I would change the prompt.",
	]) {
		// split the marker as well as the words of the claim
		for (let splitPosition = 0; splitPosition <= reply.length; splitPosition++) {
			const checkEditReply = createTopicEditReplyCheck([], editRequest)
			expect(checkEditReply(reply.slice(0, splitPosition), false) + checkEditReply(reply.slice(splitPosition))).toBe(
				reply,
			)
		}
	}
})

test("an earlier prompt save cannot support a new privacy claim", () => {
	const checkEditReply = createTopicEditReplyCheck([], {
		...editRequest,
		question: "Did you save the prompt?",
		history: [
			{
				question: "Save it.",
				answer: "Saved.",
				toolCalls: [
					{ toolName: "updateTopicPrompt", input: { prompt: "Birds" }, output: "Saved the new prompt for Garden." },
				],
			},
		],
	})
	expect(checkEditReply("Yes, I updated the prompt. I just switched your topic to public.")).toBe(
		`Yes, I updated the prompt. ${noChangesMessage}`,
	)
})

test("a long line, a split list and a following edit keep the same boundaries", () => {
	const checkEditReply = createTopicEditReplyCheck([], editRequest)
	const reply = `A release summary\n${"word ".repeat(600)}ends.\n  102. I added a feed.\n\nI changed the schedule.`
	const streamedReply = [...reply].map((character) => checkEditReply(character, false)).join("") + checkEditReply("")
	expect(streamedReply).toBe(reply.replace("I changed the schedule.", noChangesMessage))
})
