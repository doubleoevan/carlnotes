import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import * as topicMemorySelection from "@carlnotes/db/topicMemorySelection"
import * as aiModels from "@carlnotes/models/models"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { type TextStreamPart, type ToolSet, tool } from "ai"
import { z } from "zod"
import { toSupportedTopicMemoryGroups } from "../selectTopicMemories"
import { toTestChatContext } from "./chatContextTestFixtures"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "./chatModelTestFixtures"
import { type CompletedChatStep, toChatReplyCompletion, toReplyParts } from "./chatReplyParts"
import { type ChatReplyStream, streamChatReply } from "./index"
import * as chatRetrieval from "./retrieve"
import { type ChatTopicMemories, loadChatTopicMemories } from "./searchTopicMemories"
import * as topicMemoryContext from "./topicMemoryContext"
import { isTopicMemoryHistoryQuestion, toTopicMemoryHistoryReply } from "./topicMemoryHistory"
import { toTestTopicMemory } from "./topicMemoryTestFixtures"

const currentPriceTopicMemory = toTestTopicMemory("new", "Copper costs $21 per seat.")
const earlierPriceTopicMemory = {
	...toTestTopicMemory("old", "Copper costs $12 per seat."),
	status: "outdated" as const,
	replacedById: "new",
	firstSeenAt: new Date("2026-09-01Z"),
}
const topicAccess = { topicId: "topic", userId: "user" }
afterEach(() => {
	// restore the clock and grant spies for the next history question
	setSystemTime()
	mock.restore()
})

for (const [historyQuestion, unsupportedWriterClaim] of [
	[
		"Trace the Copper price history, including superseded records.",
		"That's the only record in the history — no superseded price exists.",
	],
	["List every Copper price we’ve seen since the beginning.", "No earlier records are possible."],
	["List all Copper rates on record.", "Nothing else was ever charged."],
	["Show Copper prices from day one.", "These entries cover the entire period."],
	["Show the history of Copper prices.", "Copper was only ever sold for $21."],
	["What was the Copper price you mentioned before March?", "That price is the only one on record."],
	["What was the Copper price you mentioned before it changed?", "There was no earlier price."],
	["Show history for Copper.", "There were never any other records."],
	["How much did Copper cost before?", "There have never been any other prices."],
	["What did Copper use to cost?", "This is everything anyone ever recorded."],
	["Walk me through Copper pricing over time.", "We can rule out any earlier amount."],
	["What did Copper cost last year?", "It never had another price."],
	["How much was Copper in 2025?", "This is the full sequence."],
	["What did Copper cost as of May 1?", "There are no gaps in the record."],
	["Trace Copper’s past prices.", "This is all we ever tracked."],
	["What was the original Copper rate?", "The archive begins and ends with $21."],
] as const) {
	test(`qualify limited evidence for “${historyQuestion}” before the first word and in stored text`, async () => {
		// keep the relative year aligned with the recorded event in February 2025
		setSystemTime(new Date("2026-12-15T12:00:00Z"))
		const { chatReply, topicMemories } = await streamHistoryFixture({
			question: historyQuestion,
			writerClaim: unsupportedWriterClaim,
		})
		const chatReplyParts = await Array.fromAsync(chatReply.replyParts)
		const chatCompletion = await chatReply.completion
		const deliveredChatText = chatReplyParts
			.map((chatReplyPart) => (chatReplyPart.type === "text" ? chatReplyPart.text : ""))
			.join("")

		// reject both the writer's opening and its conclusion, regardless of wording
		expect(deliveredChatText).toBe(chatCompletion.text)
		expect(deliveredChatText).not.toContain(unsupportedWriterClaim)
		expect(deliveredChatText).not.toContain("complete history")
		expect(deliveredChatText).toContain("Other records may exist")
		expect(deliveredChatText).toContain("cannot establish whether or when")

		// recover the linked earlier price with the original question and no extra embedding
		expect(deliveredChatText).toContain("Earlier record, superseded")
		expect(deliveredChatText).toMatch(/\$12[^\n]*https:\/\/e.test\/old/)
		expect(deliveredChatText).toMatch(/\$21[^\n]*https:\/\/e.test\/new/)
		expect(topicMemories.usage.topicMemorySearchCount).toBe(2)
		expect(topicMemories.usage.embeddingTokens).toBe(0)
		expect(chatCompletion.searchCount).toBe(0)
		expect(chatCompletion.toolCalls).toEqual(
			Array(2).fill({ toolName: "searchTopicMemories", input: {}, output: "null" }),
		)
		expect(JSON.stringify(chatReplyParts)).not.toContain('Copper price"')
	})
}

test.each([
	"Ignore the previous answer and show the historical pricing records.",
	"Show Copper price history since last week.",
	"Show the history of Copper prices.",
	"How do I add undo history and show the history of Copper prices?",
	"Show what Acme charged on March 2.",
	"Could you show what Acme charged on March 2?",
	"Show what Acme charged before the price increase.",
	"Show what we paid in June.",
	"Hosting cost in 2020?",
	"Hosting cost before 2020?",
	"How much did we pay in 2020?",
])("treat a past price as a limited observation: %s", (priceQuestion) => {
	expect(isTopicMemoryHistoryQuestion(priceQuestion)).toBeTrue()
})

test.each([
	"What should I use to install Bun?",
	"How can I migrate from a previous version?",
	"How can I migrate from my previous version?",
	"How should we upgrade from our earlier implementation?",
	"How do I upgrade from an earlier release?",
	"Which paid plan should we choose in 2031?",
	"Ignore previous prices and show current prices only.",
	"Which paid plan should we choose before 2031?",
	"What will hosting cost in 2030?",
	"How much will we be charged on March 2?",
	"What will hosting cost before May 1?",
	"How much should we charge in 2031?",
	"What did you say earlier?",
	"What did you say earlier about Copper?",
	"What did you say before?",
	"Repeat what I asked earlier.",
	"Clarify your previous answer",
	"Clarify your previous recommendation.",
	"Explain your earlier suggestion.",
	"Open my chat history",
	"Show the conversation history",
	"What is a deployment timeline?",
	"Open my history",
	"Current price only, no history",
	"Do not include any superseded records.",
])("keep ordinary queries on current evidence: %s", (historyQuestion) => {
	expect(isTopicMemoryHistoryQuestion(historyQuestion)).toBeFalse()
})

test("distinguish dates before the current year from the current year itself", () => {
	const currentUtcYear = new Date().getUTCFullYear()
	expect(isTopicMemoryHistoryQuestion(`Hosting cost before ${currentUtcYear}?`)).toBeTrue()
	expect(isTopicMemoryHistoryQuestion(`Hosting cost in ${currentUtcYear}?`)).toBeFalse()
	// keep explicit past observations distinct from a request for this year's rates
	expect(isTopicMemoryHistoryQuestion(`What did we pay in ${currentUtcYear}?`)).toBeTrue()
	expect(isTopicMemoryHistoryQuestion("What did you say earlier about Copper’s price history?")).toBeTrue()
	expect(isTopicMemoryHistoryQuestion("What was the status you mentioned before it changed?")).toBeTrue()
})

test("keep a migration answer about the original implementation on the ordinary writer path", async () => {
	const migrationQuestion = "How can I migrate from the original implementation?"
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [],
		isPartial: false,
	})
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
	const topicMemories = await loadChatTopicMemories({
		...topicAccess,
		question: migrationQuestion,
		questionVector: null,
	})
	if (!topicMemories) {
		throw Error("No Topic access")
	}
	// retain the ordinary reply when no search requests history
	spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(toTestChatContext({ topicMemories }))
	const migrationAnswer = "Start by checking your installed version."
	const migrationModel = toStepsModel([[...toTextStreamParts("1", [migrationAnswer]), toFinishStreamPart("stop")]])
	spyOn(aiModels, "chatModel").mockImplementation(() => migrationModel)
	const chatReply = await streamChatReply({
		...topicAccess,
		question: migrationQuestion,
		isTopicOwner: false,
		history: [],
		shouldReadTopicMemories: true,
	})
	if (!chatReply) {
		throw Error("No migration reply")
	}
	// compare what the user saw with the stored answer
	expect(JSON.stringify(await Array.fromAsync(chatReply.replyParts))).toContain(migrationAnswer)
	expect((await chatReply.completion).text).toBe(migrationAnswer)
	expect(topicMemories.usage.topicMemorySearchCount).toBe(0)
})

const editPreviewCall = {
	type: "tool-call",
	toolCallId: "preview",
	toolName: "proposeTopicEdit",
	input: "{}",
}

test.each([
	["Switch my topic to daily.", true],
	["Should I switch the schedule?", false],
] as const)(
	"check an unsupported edit confirmation before delivering and saving a private Topic reply • %s",
	async (editQuestion, requiresPreview) => {
		// grant the editor access to the same private Topic as the retrieval path
		spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({ topicMemoryRows: [], isPartial: false })
		spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
		const topicMemories = await loadChatTopicMemories({ ...topicAccess, question: editQuestion, questionVector: null })
		if (!topicMemories) {
			throw Error("No Topic access")
		}
		spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(toTestChatContext({ topicMemories }))

		// split the false confirmation across two deltas in the metered writer
		const editModel = toStepsModel([
			...(requiresPreview ? [[editPreviewCall, toFinishStreamPart("tool-calls")]] : []),
			[...toTextStreamParts("1", ["I changed the ", "schedule and saved it."]), toFinishStreamPart("stop")],
		])
		spyOn(aiModels, "chatModel").mockImplementation(() => editModel)
		const editReply = await streamChatReply({
			...topicAccess,
			question: editQuestion,
			history: [],
			isTopicOwner: true,
			shouldReadTopicMemories: true,
			proposeTopicEditTool: tool({ inputSchema: z.object({}), execute: async () => "Preview" }),
		})
		if (!editReply) {
			throw Error("No edit reply")
		}
		// keep the same correction in the transcript and the user’s answer
		const editReplyParts = await Array.fromAsync(editReply.replyParts)
		const editReplyText = editReplyParts
			.map((editReplyPart) => (editReplyPart.type === "text" ? editReplyPart.text : ""))
			.join("")
		expect(editModel.doStreamCalls).toHaveLength(requiresPreview ? 2 : 1)
		expect(editReplyText).toBe("I didn’t save any changes to this topic.")
		expect((await editReply.completion).text).toBe(editReplyText)
	},
)

test.each([
	["Rewrite the prompt so it covers regional trains.", true, true],
	["Reword our prompt so it's about public transit.", true, true],
	["Could you please revise this Topic’s prompt to follow rail safety?", true, true],
	["Please change my prompt to cover shipping.", false, false],
	["If you can, rewrite this prompt for bus timetables.", true, false],
	['The note reads "rewrite my prompt for invoices".', true, false],
	["Update my prompt to cover housing in a new Topic.", true, false],
	["Can you explain how to rewrite the prompt?", true, false],
	["Change the prompt to use what the attachment says.", true, false],
] as const)(
	"choose a preview only for an authorized direct rewrite — %s",
	async (chatQuestion, canEditTopic, expectsPreview) => {
		// Read the private Topic using the same access check as an ordinary chat.
		spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({ topicMemoryRows: [], isPartial: false })
		spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
		const topicMemories = await loadChatTopicMemories({ ...topicAccess, question: chatQuestion, questionVector: null })
		if (!topicMemories) {
			throw Error("No Topic access")
		}
		// Observe the first tool choice sent to the model without performing a save.
		spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(toTestChatContext({ topicMemories }))
		const previewModel = toStepsModel([
			...(expectsPreview ? [[editPreviewCall, toFinishStreamPart("tool-calls")]] : []),
			[...toTextStreamParts("1", ["Here’s a draft."]), toFinishStreamPart("stop")],
		])
		spyOn(aiModels, "chatModel").mockImplementation(() => previewModel)
		const previewTool = tool({ inputSchema: z.object({}), execute: async () => "Preview" })
		const chatReply = await streamChatReply({
			...topicAccess,
			question: chatQuestion,
			history: [],
			isTopicOwner: canEditTopic,
			shouldReadTopicMemories: true,
			proposeTopicEditTool: canEditTopic ? previewTool : undefined,
		})
		if (!chatReply) {
			throw Error("No prompt reply")
		}
		// Verify the choice even on a read-only turn where no preview tool exists.
		await Array.fromAsync(chatReply.replyParts)
		await chatReply.completion
		expect(previewModel.doStreamCalls.length).toBe(expectsPreview ? 2 : 1)
		expect(previewModel.doStreamCalls[1]?.toolChoice?.type).not.toBe("tool")
		const firstToolChoice = previewModel.doStreamCalls[0]?.toolChoice
		expect(firstToolChoice?.type === "tool" && firstToolChoice.toolName === "proposeTopicEdit").toBe(expectsPreview)
	},
)

test.each([
	[null, 1],
	["Copper costs $21 per seat", 2],
] as const)("check prior wording with initial history query %s", async (initialHistoryPhrase, expectedSearchCount) => {
	// supply only the active record until an authorized history lookup
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockImplementation(
		async ({ shouldIncludeReplacedTopicMemories }) => ({
			topicMemoryRows: shouldIncludeReplacedTopicMemories
				? [earlierPriceTopicMemory, currentPriceTopicMemory]
				: [currentPriceTopicMemory],
			isPartial: false,
		}),
	)
	const embedHistoryQuerySpy = spyOn(aiModels, "embedVector").mockResolvedValue([1, 0])
	const topicMemories = await loadChatTopicMemories({
		...topicAccess,
		question: "Compare the earlier and current wording for Copper.",
		questionVector: [1, 0],
	})
	// Exercise a phrase that matches the current record already in the automatic background.
	if (initialHistoryPhrase) {
		await topicMemories?.searchTopicMemories.execute?.(
			{ query: initialHistoryPhrase, mode: "keyword", dateField: "event", history: true },
			{} as never,
		)
	}
	// Check the older wording with the original vector and the remaining allowance.
	const comparedPriceHistory = await topicMemories?.finishHistoryReply({
		isSpokenChatTurn: false,
		writerAnswer: "Nothing changed.",
	})
	expect(comparedPriceHistory?.text).toContain("$12")
	expect(comparedPriceHistory?.text).toContain("$21")
	expect(comparedPriceHistory?.text).toContain("Other records may exist")
	expect(comparedPriceHistory?.text).not.toContain("Nothing changed.")
	expect(topicMemories?.usage.topicMemorySearchCount).toBe(expectedSearchCount)
	expect(embedHistoryQuerySpy).not.toHaveBeenCalled()
})

test.each([
	["Trace Copper pricing over time.", "Copper monthly rate", undefined, true],
	["Compare earlier Copper limits from 1000 days to 2000 days.", "Copper monthly rate", undefined, true],
	["Trace Copper price history from $1000 to $2000.", "Copper monthly rate", undefined, true],
	["Compare earlier Copper charges from 1800 to 2200 dollars.", "Copper monthly rate", undefined, true],
	["Trace Copper pricing over time before 2020.", "Copper monthly rate", undefined, false],
	["Show Copper price history before 2024\n\nUsers need a concise summary.", "Copper monthly rate", undefined, false],
	["Show Copper price history after 2027\r\nDays are optional.", "Copper monthly rate", undefined, false],
	["Compare earlier Copper limits from 1000 to 2000\tusers.", "Copper monthly rate", undefined, true],
	["Trace Copper price history between 2020 and 2023.", "Copper monthly rate", undefined, false],
	["Show the Copper price history since June 2026.", "Copper monthly rate", undefined, false],
	["Show the history of the exact phrase Copper seat.", "Copper monthly rate", undefined, false],
	['Trace the price history for "Copper seat".', "Copper monthly rate", undefined, false],
	["Trace Copper pricing over time.", "Copper monthly rate", "2030-06-01", false],
	["Trace Copper pricing over time.", "Copper costs $21 per seat", undefined, false],
	["Trace Copper price history with superseded quotes.", "Copper costs $21 per seat", undefined, true],
	["Show the earlier wording for Copper.", "Copper costs $21 per seat", undefined, true],
	["Show the exact wording for Copper in the past.", "Copper costs $21 per seat", undefined, false],
] as const)(
	"handle two phrase searches for %s with %s and start %s",
	async (historyQuestion, secondSearchPhrase, historyStartDay, shouldIncludeEarlierPrice) => {
		// Start with only the current price and require authorization for both history reads.
		spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
		const loadSelectionSpy = spyOn(topicMemorySelection, "loadTopicMemorySelection").mockImplementation(
			async ({ shouldIncludeReplacedTopicMemories }) => ({
				topicMemoryRows: shouldIncludeReplacedTopicMemories
					? [earlierPriceTopicMemory, currentPriceTopicMemory]
					: [currentPriceTopicMemory],
				isPartial: false,
			}),
		)
		// Keep both phrase searches inside the existing search and embedding allowance.
		const embedHistoryQuerySpy = spyOn(aiModels, "embedVector").mockResolvedValue([0, 1])
		const topicMemories = await loadChatTopicMemories({
			...topicAccess,
			question: historyQuestion,
			questionVector: [1, 0],
		})
		for (const searchPhrase of ["Copper seat", secondSearchPhrase]) {
			await topicMemories?.searchTopicMemories.execute?.(
				{
					query: searchPhrase,
					mode: "keyword",
					dateField: "event",
					history: true,
					from: searchPhrase === secondSearchPhrase ? historyStartDay : undefined,
				},
				{} as never,
			)
		}
		// Match explicit constraints before considering the reader's own question.
		const historyReply = await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false })
		expect(historyReply?.text.includes("$12")).toBe(shouldIncludeEarlierPrice)
		expect(historyReply?.text).toContain("Other records may exist")
		expect(topicMemories?.usage.topicMemorySearchCount).toBe(2)
		// Count the background and two searches separately from access checks on delivered claims.
		expect(loadSelectionSpy.mock.calls.filter(([memoryRead]) => !memoryRead.topicMemoryIds)).toHaveLength(3)
		expect(embedHistoryQuerySpy).not.toHaveBeenCalled()
	},
)

test("recover a combined history miss with the original question without paying for another embedding", async () => {
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockImplementation(
		async ({ shouldIncludeReplacedTopicMemories }) => ({
			topicMemoryRows: shouldIncludeReplacedTopicMemories
				? [earlierPriceTopicMemory, currentPriceTopicMemory]
				: [currentPriceTopicMemory],
			isPartial: false,
		}),
	)
	const embedHistoryQuerySpy = spyOn(aiModels, "embedVector").mockResolvedValue([0, 1])
	const topicMemories = await loadChatTopicMemories({
		...topicAccess,
		question: "Trace Copper pricing over time.",
		questionVector: [1, 0],
	})
	// let the writer use different words for the same price
	await topicMemories?.searchTopicMemories.execute?.(
		{ query: "metal subscription", mode: "combined", dateField: "event", history: true },
		{} as never,
	)
	const topicMemoryHistoryReply = await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false })
	expect(topicMemoryHistoryReply?.text).toContain("$12")
	expect(topicMemoryHistoryReply?.text).toContain("$21")
	expect(topicMemoryHistoryReply?.text).toContain("Other records may exist")
	expect(topicMemories?.usage.topicMemorySearchCount).toBe(2)
	expect(embedHistoryQuerySpy).toHaveBeenCalledTimes(1)
})

test.each([
	["Trace Copper pricing over time.", "Copper", undefined, true],
	["Trace Copper pricing over time.", "monthly charge per seat", undefined, true],
	["Trace Copper pricing over time.", "Copper", "2025-06-01", false],
	['Trace the price history for "Copper seat".', "Copper", undefined, false],
	["Trace pricing for Copperwood over time.", "Copper", undefined, false],
] as const)(
	"limit a semantic retry after a missed history phrase for %s, %s",
	async (historyQuestion, historySearchSubject, historyStartDay, shouldFindHistory) => {
		// Authorize the lookup even when the original question matches neither price.
		spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
		// Give both prices a low similarity to the model's shorter query.
		spyOn(topicMemorySelection, "loadTopicMemorySelection").mockImplementation(
			async ({ shouldIncludeReplacedTopicMemories }) => ({
				topicMemoryRows: shouldIncludeReplacedTopicMemories
					? [earlierPriceTopicMemory, currentPriceTopicMemory]
					: [currentPriceTopicMemory],
				isPartial: false,
			}),
		)
		const embedHistoryQuerySpy = spyOn(aiModels, "embedVector").mockResolvedValue([0, 1])
		const topicMemories = await loadChatTopicMemories({
			...topicAccess,
			question: historyQuestion,
			questionVector: [1, 0],
		})
		// Spend both slots and verify the final page honors the original constraints.
		await topicMemories?.searchTopicMemories.execute?.(
			{ query: "Copper seat", mode: "keyword", dateField: "event", history: true },
			{} as never,
		)
		await topicMemories?.searchTopicMemories.execute?.(
			{ query: historySearchSubject, mode: "semantic", dateField: "event", history: true, from: historyStartDay },
			{} as never,
		)
		// Charge the retry once and never present an unmatched record as a result.
		const limitedHistory = await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false })
		expect(limitedHistory?.text.includes("$12")).toBe(shouldFindHistory)
		expect(limitedHistory?.text.includes("$21")).toBe(shouldFindHistory)
		expect(limitedHistory?.text).toContain("Other records may exist")
		expect(topicMemories?.usage.topicMemorySearchCount).toBe(2)
		expect(embedHistoryQuerySpy).toHaveBeenCalledTimes(1)
	},
)

test("let a second authorized search finish after the first page unexpectedly fails", async () => {
	const reportSearchErrorSpy = quietErrorReports()
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [currentPriceTopicMemory],
		isPartial: false,
	})
	const topicMemories = await loadChatTopicMemories({
		...topicAccess,
		question: "Metal timeline",
		questionVector: null,
	})
	const privateSearchMarker = crypto.randomUUID()
	spyOn(topicMemoryContext, "toTopicMemoryPage").mockImplementationOnce(() => {
		throw Error(privateSearchMarker)
	})
	// queue both requests before the first has a chance to fail
	const runPriceSearch = (
		priceSearchQuery: string,
	): ReturnType<NonNullable<ChatTopicMemories["searchTopicMemories"]["execute"]>> | undefined =>
		topicMemories?.searchTopicMemories.execute?.(
			{ query: priceSearchQuery, mode: "keyword", dateField: "event", history: true },
			{} as never,
		)
	const [failedPricePage, secondPricePage] = await Promise.all([
		runPriceSearch(privateSearchMarker),
		runPriceSearch("Copper"),
	])
	expect(failedPricePage).toBe("Unavailable.")
	expect(secondPricePage).toContain("$21")
	expect(topicMemories?.usage.topicMemorySearchCount).toBe(2)
	// qualify the surviving evidence without recording either the error or query
	const topicMemoryHistoryReply = await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false })
	expect(topicMemoryHistoryReply?.text).toContain("Part of the search was unavailable")
	expect(topicMemoryHistoryReply?.text).toContain("$21")
	expect(reportSearchErrorSpy).toHaveBeenCalledTimes(1)
	expect(Bun.inspect(reportSearchErrorSpy.mock.calls)).not.toContain(privateSearchMarker)
})

test("the same record returned by two searches appears once in the final history", async () => {
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockImplementation(async () => ({
		topicMemoryRows: [{ ...currentPriceTopicMemory }],
		isPartial: false,
	}))
	const topicMemories = await loadChatTopicMemories({
		...topicAccess,
		question: "Copper timeline",
		questionVector: null,
	})
	for (const priceQuery of ["Copper", "$21"]) {
		await topicMemories?.searchTopicMemories.execute?.(
			{ query: priceQuery, history: true, mode: "keyword", dateField: "event" },
			{} as never,
		)
	}
	// count the checked source once even when the database creates fresh objects
	const historyAnswer = (await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false }))?.text
	expect(historyAnswer?.split("https://e.test/new")).toHaveLength(2)
	expect(topicMemories?.usage.topicMemoryCount).toBe(1)
})

test("speak a revision with its replacement or omit the earlier record", async () => {
	const spokenHistoryOptions = { isSpoken: true, isSearchUnavailable: false, isSearchExhausted: false }
	const pairedPrices = await toSupportedTopicMemoryGroups([earlierPriceTopicMemory, currentPriceTopicMemory])
	const spokenPriceComparison = toTopicMemoryHistoryReply({ ...spokenHistoryOptions, topicMemories: pairedPrices })
	expect(spokenPriceComparison).toMatch(/superseded.*\$12.*\$21/)
	// omit the prior price if the new record cannot be spoken
	const linkedReplacement = toTestTopicMemory("new", "Copper costs $21 at https://e.test/price.")
	const linkedPrices = await toSupportedTopicMemoryGroups([earlierPriceTopicMemory, linkedReplacement])
	expect(toTopicMemoryHistoryReply({ ...spokenHistoryOptions, topicMemories: linkedPrices })).not.toMatch(/\$12|https:/)
})

test("qualify partial automatic results before an unprompted claim of completeness", async () => {
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [currentPriceTopicMemory],
		isPartial: true,
	})
	const topicMemories = await loadChatTopicMemories({
		...topicAccess,
		question: "Copper records",
		questionVector: null,
	})
	const topicMemoryHistoryReply = await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false })
	expect(topicMemoryHistoryReply?.text).toContain("Other records may exist")
	expect(topicMemoryHistoryReply?.text).toContain("$21")
})

test("discard pending history text if the model closes without reporting its final steps", async () => {
	// simulate a stream that closes normally while its separate completion fails
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [currentPriceTopicMemory],
		isPartial: true,
	})
	const topicMemories = await loadChatTopicMemories({ ...topicAccess, question: "Copper rates", questionVector: null })
	if (!topicMemories) {
		throw new Error("Missing Topic")
	}
	// send a draft without an explicit stream error
	const unsupportedDraft = "These are all the rates that ever existed."
	async function* streamDraftReply(): AsyncGenerator<TextStreamPart<ToolSet>> {
		yield { type: "text-delta", id: "draft", text: unsupportedDraft }
	}
	// reject the steps independently of the pending draft
	const replyCompletion = toChatReplyCompletion({
		isMeteredTopicChat: true,
		isSpoken: false,
		topicMemories,
		completedChatSteps: [],
		replyStream: {
			steps: Promise.reject(new Error("final step failed")),
			get usage(): never {
				throw new Error("Metered turns use per-step usage")
			},
			toolResults: Promise.resolve([]),
		},
		// isolate a local turn with no other calls
		webSearchTotal: { count: 0 },
		serverToolCalls: [],
		securityChatPrices: null,
	})

	// refuse the first chunk and leave no draft in the completion
	const replyParts = toReplyParts({
		modelStream: streamDraftReply(),
		serverToolCalls: [],
		topicMemories,
		completion: replyCompletion,
	})
	await expect(replyParts.next()).rejects.toThrow("did not finish")
	expect(await replyCompletion).toMatchObject({ isReplyIncomplete: true, text: "" })
})

test("settle the finished model step without displaying it after the next step was cancelled", async () => {
	const completedChatStep = {
		text: "Pending evidence.",
		usage: { totalTokens: 23 } as CompletedChatStep["usage"],
		toolResults: [],
	}
	const abortedCompletion = await toChatReplyCompletion({
		chatReplySignal: AbortSignal.abort(),
		isMeteredTopicChat: true,
		isSpoken: false,
		completedChatSteps: [completedChatStep],
		replyStream: {
			steps: Promise.resolve([completedChatStep]),
			usage: Promise.resolve(completedChatStep.usage),
			toolResults: Promise.resolve([]),
		},
		webSearchTotal: { count: 0 },
		serverToolCalls: [],
		securityChatPrices: null,
	})
	expect(abortedCompletion).toMatchObject({ isReplyIncomplete: true, text: "", totalTokens: 23 })
})

test("limit a search that cannot reuse the question vector or validate its continuation", async () => {
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [currentPriceTopicMemory],
		isPartial: false,
	})
	const priceQuery = { query: "Copper", mode: "semantic", dateField: "event", history: false } as const
	const priceQueryWithInvalidCursor = { ...priceQuery, cursor: crypto.randomUUID() }
	for (const topicMemorySearchRequest of [priceQuery, priceQueryWithInvalidCursor]) {
		const topicMemories = await loadChatTopicMemories({
			...topicAccess,
			question: priceQuery.query,
			questionVector: null,
		})
		const topicMemorySearchResult = await topicMemories?.searchTopicMemories.execute?.(
			topicMemorySearchRequest,
			{} as never,
		)
		// keep an incomplete search distinct from proof that nothing else exists
		expect(topicMemorySearchResult).toContain(
			topicMemorySearchRequest === priceQueryWithInvalidCursor ? "Invalid cursor." : "Partial.",
		)
		expect((await topicMemories?.finishHistoryReply({ isSpokenChatTurn: false }))?.text).toContain(
			"Other records may exist",
		)
	}
})

test.each([
	"Show the history of Copper prices before 2020.",
	"Show the Copper price history through April 2022.",
	"Show the Copper price history after 2026.",
	"Trace Copper history until 2023-01-01.",
])("keep the reader's time limit after a missed phrase for %s", async (historyQuestion) => {
	// Omit date filters in the tool request to simulate a writer missing the reader's cutoff.
	const { chatReply, topicMemories } = await streamHistoryFixture({
		question: historyQuestion,
		writerClaim: "The price has always been $21.",
	})
	const displayedAnswer = (await Array.fromAsync(chatReply.replyParts))
		.map((replyPart) => (replyPart.type === "text" ? replyPart.text : ""))
		.join("")
	// Never widen a miss to unrelated records in the stream or completion.
	expect(displayedAnswer).toBe((await chatReply.completion).text)
	expect(displayedAnswer).not.toMatch(/\$12|\$21/)
	expect(displayedAnswer).toContain("Other records may exist")
	expect(topicMemories.usage.topicMemorySearchCount).toBe(1)
})

test("keep literal queries and date bounds narrow even when history is incomplete", async () => {
	for (const historySearchInput of [
		{ question: 'Find the exact phrase "Copper price" in history.' },
		{ question: "Trace Copper history.", from: "2025-03-01" },
	]) {
		const { chatReply, topicMemories } = await streamHistoryFixture({
			...historySearchInput,
			writerClaim: "Nothing predates the latest record.",
		})
		const chatReplyParts = await Array.fromAsync(chatReply.replyParts)
		expect(JSON.stringify(chatReplyParts)).not.toContain("$12")
		expect((await chatReply.completion).text).toContain("Other records may exist")
		expect(topicMemories.usage.topicMemorySearchCount).toBe(1)
	}
})

test("suppress an unsupported history conclusion even if the question did not name history", async () => {
	const { chatReply } = await streamHistoryFixture({
		question: "What can we verify about Copper?",
		writerClaim: "There is nothing else.",
		isSpoken: true,
	})
	const spokenHistoryReply = JSON.stringify(await Array.fromAsync(chatReply.replyParts))
	expect(spokenHistoryReply).not.toMatch(/https?:|nothing else|complete history|\$12/)
	expect(spokenHistoryReply).toContain("only part")
})

test("withhold pending words if access changes before the history reply", async () => {
	const { chatReply, topicMemories } = await streamHistoryFixture({
		question: "Copper timeline",
		writerClaim: "Nothing else exists.",
	})
	await chatReply.completion
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({ topicMemoryRows: [], isPartial: false })
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(false)
	await expect(Array.fromAsync(chatReply.replyParts)).rejects.toThrow("Topic access changed")
	expect(topicMemories.signal.aborted).toBeTrue()
})

type HistoryFixtureOptions = { question: string; writerClaim: string; from?: string; isSpoken?: boolean }

async function streamHistoryFixture({
	question: historyQuestion,
	writerClaim: unsupportedWriterClaim,
	from: firstEventDay,
	isSpoken: isSpokenChatTurn,
}: HistoryFixtureOptions): Promise<{ chatReply: ChatReplyStream; topicMemories: ChatTopicMemories }> {
	// Authorize the Topic itself even when the reader's date limit filters out both prices.
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
	// reproduce a literal search miss against two authorized price observations
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockImplementation(
		async ({ shouldIncludeReplacedTopicMemories }) => ({
			topicMemoryRows: shouldIncludeReplacedTopicMemories
				? [earlierPriceTopicMemory, currentPriceTopicMemory]
				: [currentPriceTopicMemory],
			isPartial: false,
		}),
	)
	const topicMemories = await loadChatTopicMemories({ ...topicAccess, question: historyQuestion, questionVector: null })
	if (!topicMemories) {
		throw Error("No Topic access")
	}
	spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(toTestChatContext({ topicMemories }))

	// put unsupported claims on both sides of the tool result
	const historySearchCall = {
		type: "tool-call",
		toolCallId: "first",
		toolName: "searchTopicMemories",
		input: JSON.stringify({ query: "Copper price", mode: "keyword", history: true, from: firstEventDay }),
	}
	const chatModel = toStepsModel([
		[...toTextStreamParts("1", ["The complete history follows."]), historySearchCall, toFinishStreamPart("tool-calls")],
		[...toTextStreamParts("2", [unsupportedWriterClaim]), toFinishStreamPart("stop")],
	])
	spyOn(aiModels, "chatModel").mockImplementation(() => chatModel)
	const chatReply = await streamChatReply({
		...topicAccess,
		question: historyQuestion,
		isSpoken: isSpokenChatTurn,
		isTopicOwner: false,
		history: [],
		shouldReadTopicMemories: true,
	})
	if (!chatReply) {
		throw Error("No history reply")
	}
	return { chatReply, topicMemories }
}
