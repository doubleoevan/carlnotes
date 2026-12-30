import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import { chatReplyLine } from "@carlnotes/contracts/routeShapes"
import * as topicMemorySelection from "@carlnotes/db/topicMemorySelection"
import * as aiModels from "@carlnotes/models/models"
import { toTestChatContext } from "@carlnotes/pipeline/chat/chatContextTestFixtures"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "@carlnotes/pipeline/chat/chatModelTestFixtures"
import { type ChatReplyStream, streamChatReply } from "@carlnotes/pipeline/chat/index"
import * as chatRetrieval from "@carlnotes/pipeline/chat/retrieve"
import { loadChatTopicMemories } from "@carlnotes/pipeline/chat/searchTopicMemories"
import { toTestTopicMemory } from "@carlnotes/pipeline/chat/topicMemoryTestFixtures"
import * as suggestedReplySettings from "@carlnotes/server/suggestedReplySettings"
import { tool } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { Hono } from "hono"
import { z } from "zod"
import { TEST_ANALYTICS_PROPERTIES } from "../analyticsTestFixtures"
import { toEmptyChatTurnToolCalls } from "../tool/chatTools"
import { streamChatTurn } from "./chatTurnStream"
import * as chatTurns from "./chatTurns"
import * as linkPreviews from "./linkPreviews"

const topicAccess = { topicId: "copper", userId: "user" }
const currentPriceQuestion = "How much does Copper cost now?"
const currentPriceAnswer = "Copper costs $21 per seat today. [Current price](https://e.test/current)"
const currentPriceFinding = {
	foundAt: new Date("2026-11-12Z"),
	relevanceScore: 1,
	relevanceExplanation: "Current seat price.",
	findingId: "price",
	title: "Current pricing",
	url: "https://e.test/current",
	text: "Copper now costs $21 per seat.",
}
afterEach(() => {
	// restore the clock and model after each standalone turn
	setSystemTime()
	mock.restore()
})

for (const topicMemoryCount of [0, 1, 12]) {
	test(`deliver and save the current Finding with ${topicMemoryCount} matching Topic Memories`, async () => {
		const { displayedAnswer, answerToSave, topicMemoryBackground } = await readTopicAnswer({
			question: currentPriceQuestion,
			topicMemoryCount,
			writerAnswer: currentPriceAnswer,
		})
		expect(topicMemoryBackground.includes("Partial.")).toBe(topicMemoryCount === 12)
		expect(topicMemoryBackground.includes("$12")).toBe(topicMemoryCount > 0)
		expect(displayedAnswer).toBe(currentPriceAnswer)
		expect(answerToSave).toBe(displayedAnswer)
	})
	for (const [ordinaryQuestion, ordinaryAnswer] of [
		["Plan a release.", "Back up all records before deployment."],
		["How can I add undo history to my editor?", "Record each action on a stack."],
		["Can you draft a timeline for our next release?", "Start testing on Monday. Ship on Friday."],
		[
			"Summarize last week's Findings and recommend next steps.",
			"All four checks passed, so confirm there's a release decision on record.",
		],
		["Give me a launch plan.", "Every build passed, so put the launch date on record."],
		["Give me a deployment plan.", "Run all previously failing tests before deploying."],
		["What should I do first?", "Rerun every earlier check."],
		["List the next steps.", "* Run all previously failing tests before deploying."],
		["List the remaining work.", "- Run all previously failing tests\n- Review the release notes"],
		["Plan my next release.", "Review all previous changes before launch."],
		["Summarize Findings since last week.", "Copper shipped an update."],
		["Summarize last week’s Findings and recommend next steps", `${currentPriceAnswer}\n\nReview the budget.`],
		["What does a seat cost?", "Copper costs only $21 per seat. [Current price](https://e.test/current)"],
		[
			"Could you draft a multi-step timeline for the next release?",
			"  Start with the budget.  \n\nReview all costs.\n\nThen run the tests.  ".trim(),
		],
		[
			"What does Copper cost now?",
			`${currentPriceAnswer}\n\nAn earlier claim has no change date. We can't confirm when it changed.`,
		],
		["How should I prepare?", "First, review your records. Nothing else is needed."],
		["Plan the next quarter.", "Use the $500 budget that was approved for next year."],
		["How much does a year cost?", "The annual subscription costs $2000."],
		["What does Copper cost today?", "Copper costs $21 per seat now. [Current price](https://e.test/current)"],
		["What should I check?", "Review all records before you decide."],
		["Draft a timeline for releasing Copper next month.", "Complete all tests before launch."],
		["Summarize yesterday’s Findings.", currentPriceAnswer],
		["Summarize the Findings from yesterday.", currentPriceAnswer],
		["Review the Scans for yesterday and suggest next steps.", "Check the new release first."],
		["Plan a timeline for the upcoming launch.", "Ask for feedback on Tuesday."],
		["Recap the previous week’s findings, then suggest next steps.", "Review the new release on Monday."],
	] as const) {
		test(`preserve “${ordinaryQuestion}” with ${topicMemoryCount} matching Topic Memories`, async () => {
			const { displayedAnswer, answerToSave } = await readTopicAnswer({
				question: ordinaryQuestion,
				topicMemoryCount,
				writerAnswer: ordinaryAnswer,
			})
			expect(displayedAnswer).toBe(ordinaryAnswer)
			expect(answerToSave).toBe(ordinaryAnswer)
		})
	}
}

test.each([0, 1, 12])(
	"discard unverified historical amounts on a current request with %i Topic Memories",
	async (topicMemoryCount) => {
		// put the unsupported history before the correct current price
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: currentPriceQuestion,
			topicMemoryCount,
			writerAnswer: `Copper cost $7 in 2019. It rose to $21 in 2021. [Source](https://e.test/price)\n\n${currentPriceAnswer}`,
		})
		expect(displayedAnswer).toContain(currentPriceAnswer)
		expect(displayedAnswer).not.toContain("Other records may exist")
		expect(displayedAnswer).not.toMatch(/2019|2021|\$7|e\.test\/price/)
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test.each([
	["How much does Copper cost now? Cite the current Finding.", 1],
	["What is the current price of Copper?", 0],
	["What does Copper currently cost? Please cite your source.", 12],
] as const)("recover a missing price and citation for %s", async (priceQuestion, topicMemoryCount) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: priceQuestion,
		topicMemoryCount,
		writerAnswer: "I have no matching information. Try asking the provider.",
	})
	// recover the exact statement once, with no stale price or speculative language
	expect(displayedAnswer).toContain(currentPriceFinding.text)
	expect(displayedAnswer).toContain(currentPriceFinding.url)
	expect(displayedAnswer).not.toMatch(/\$12|no matching|provider/)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	"What does Copper Pro cost today?",
	"What is the current price of Steel?",
	"How much does Copper cost now? Compare it with Steel.",
])("avoid a price substitution when the question needs more evidence — %s", async (priceQuestion) => {
	const writerAnswer = "Please check the terms of the plans you want to compare."
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: priceQuestion,
		topicMemoryCount: 12,
		writerAnswer,
	})
	expect(displayedAnswer).toBe(writerAnswer)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	["Copper costs $21 per year.", false],
	["Copper Pro costs $21 per month.", false],
	["Copper costs $21 per month only with a long contract.", false],
	["Copper currently costs $21 per user.", true],
] as const)("verify the entire direct price statement — %s", async (unsupportedPriceClaim, isSpokenQuestion) => {
	// keep the same amount and source while changing the unit, plan or condition
	const monthlyPriceFinding = { ...currentPriceFinding, text: "Copper currently costs $21 per month." }
	// read the final answer and the saved copy through the stream
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 12,
		priceFinding: monthlyPriceFinding,
		writerAnswer: isSpokenQuestion
			? unsupportedPriceClaim
			: `${unsupportedPriceClaim} [Source](https://e.test/current)`,
		isSpoken: isSpokenQuestion,
	})
	// use only the verified statement and omit links in speech
	expect(displayedAnswer).toContain(monthlyPriceFinding.text)
	expect(displayedAnswer).not.toContain(unsupportedPriceClaim)
	expect(displayedAnswer.includes(monthlyPriceFinding.url)).toBe(!isSpokenQuestion)
	expect(answerToSave).toBe(displayedAnswer)
})

test("avoid a history warning when a writer limits its background before giving a plan", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Can you draft a timeline for our next release?",
		topicMemoryCount: 12,
		writerAnswer: "All I have is a note about tests.\n\nStart with a design review. Test the build on Tuesday.",
	})
	expect(displayedAnswer).toBe("Start with a design review. Test the build on Tuesday.")
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([0, 1, 12])(
	"keep a Findings summary and advice without a history warning with %i Topic Memories",
	async (topicMemoryCount) => {
		const summaryAndAdvice = "The release passed testing. Review the rollout on Friday."
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: "Recap last week's Findings and suggest next steps.",
			topicMemoryCount,
			writerAnswer: `The tests were all first observed on Tuesday. ${summaryAndAdvice}`,
		})
		// drop unsupported background without replacing the requested summary
		expect(displayedAnswer).toBe(summaryAndAdvice)
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test("keep the limit when a summary also requests history", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Summarize the price history and recommend a next step.",
		topicMemoryCount: 12,
		writerAnswer: "Those were all the prices ever recorded. Review the contract.",
	})
	expect(displayedAnswer).not.toContain("all the prices")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).toContain("Review the contract")
	expect(answerToSave).toBe(displayedAnswer)
})

test("keep a supported amount when a Finding headline conflicts with its full text", async () => {
	const writerAnswer = "Copper now costs $30 per seat. [Current price](https://e.test/current)"
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 12,
		writerAnswer,
		priceFinding: { ...currentPriceFinding, title: currentPriceFinding.text, text: "Copper now costs $30 per seat." },
	})
	expect(displayedAnswer).toBe(writerAnswer)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each(["- ", "* ", "1. "])("keep tasks in separate list items with the marker %s", async (listMarker) => {
	const releaseTasks = ["Run the full suite on Monday", "Ship on Tuesday", "Set a monitoring period of one week"]
		.map((releaseTask) => listMarker + releaseTask)
		.join("\n")
	// verify both paths with an incomplete background and one list without punctuation
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Can you draft a timeline for our next release?",
		topicMemoryCount: 12,
		writerAnswer: releaseTasks,
	})
	expect(displayedAnswer).toBe(releaseTasks)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	"- This covers the entire period\n- Set a reminder",
	"- These are all\n- the records in the Topic",
	"- These are all the earlier observations\n- Prepare the report",
	"- Run all previously failing tests\n- These are all the earlier observations",
])("keep an unsupported claim of completeness out of a list — %s", async (unverifiedList) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "How should I prepare?",
		topicMemoryCount: 12,
		writerAnswer: `Check the budget first.\n\n${unverifiedList}`,
	})
	expect(displayedAnswer).toContain("Check the budget first.")
	expect(displayedAnswer).not.toMatch(/entire period|these are all/i)
	expect(displayedAnswer).toContain("Other records may exist")
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	"This was the only pricing record in this Topic.",
	"Nothing in the records dates the price change.",
	"The current Finding never names the earlier price.",
	"The new Finding never quotes that earlier price as current.",
])("drop an unrequested comment about the available sources along with its warning — %s", async (sourceComment) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\n${sourceComment}`,
	})
	expect(displayedAnswer).toBe(currentPriceAnswer)
	expect(displayedAnswer).toBe(answerToSave)
})

test("remove unsolicited commentary about a search without replacing a current answer", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 1,
		writerAnswer: `${currentPriceAnswer}\n\nThis was the only pricing record I found in this Topic.`,
	})
	expect(displayedAnswer).toBe(currentPriceAnswer)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	[
		"Draft a plan for next month's launch.",
		"The records list several events, all on Tuesday.",
		"Test the release on Monday. Ship on Wednesday.",
	],
	[
		"Summarize this week's Findings and recommend a next step.",
		"All seven tests passed, so these are all the previous records.",
		"Keep the launch date.",
	],
	["Summarize this week's Findings.", "All the tests ever recorded passed.", "Review the rollout."],
	[
		"Summarize this week's Findings and recommend a next step.",
		"The build passed every check on record.",
		"The release passed its smoke test. Review the rollout.",
	],
] as const)(
	"remove an unverified generalization without a history warning for %s",
	async (ordinaryQuestion, unsupportedClaim, supportedAnswer) => {
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: ordinaryQuestion,
			topicMemoryCount: 12,
			writerAnswer: `${unsupportedClaim}\n\n${supportedAnswer}`,
		})
		expect(displayedAnswer).toBe(supportedAnswer)
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test.each([
	["Source: https://e.test/current", true],
	["[Source](https://e.test/current)", true],
	["That’s from an earlier release source ([Report](https://e.test/current))", true],
	["This comes from the Finding [Details](https://e.test/current)", true],
	["That is from a report [Source](https://other.test/claim)", false],
	["The earlier report disagrees [Report](https://e.test/current)", false],
	["Source: https://other.test/claim", false],
] as const)(
	"separate a supported citation from an unsupported conclusion in %s",
	async (sourceReference, hasTrustedSource) => {
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: "What is the price unit for Copper?",
			topicMemoryCount: 12,
			writerAnswer: `Copper charges per seat. ${sourceReference} — that is the only record.`,
		})
		expect(displayedAnswer).toContain("Copper charges per seat.")
		expect(displayedAnswer.includes("https://e.test/current")).toBe(hasTrustedSource)
		expect(displayedAnswer).not.toMatch(/only record|other\.test/)
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test("keep an unsupported fee out of a verified mixed citation label", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Trace the price history and give the current price.",
		topicMemoryCount: 12,
		writerAnswer: "Copper costs $21 per seat today. [Plus a $99 fee](https://e.test/current)",
	})
	expect(displayedAnswer).toContain("$21")
	expect(displayedAnswer).toContain("https://e.test/current")
	expect(displayedAnswer).not.toContain("$99")
	expect(answerToSave).toBe(displayedAnswer)
})

test("use the current Finding when the writer misquotes the same claim at an old price", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 12,
		writerAnswer: "Copper costs $12 per seat today. [Source](https://e.test/price)",
	})
	expect(displayedAnswer).toContain("$21")
	expect(displayedAnswer).toContain("https://e.test/current")
	expect(displayedAnswer).not.toMatch(/\$12|e\.test\/price/)
	expect(answerToSave).toBe(displayedAnswer)
})

test("reject a different product's price even when that amount occurs in the Findings", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Summarize the Copper release.",
		topicMemoryCount: 12,
		writerAnswer: "Copper costs $12 per seat today. [Source](https://e.test/price)",
		additionalFindings: [
			{
				...currentPriceFinding,
				findingId: "other",
				url: "https://e.test/other",
				text: "Zinc currently costs $12 per seat.",
			},
		],
	})
	// restore the matching Finding with its own link
	expect(displayedAnswer).toContain("$21")
	expect(displayedAnswer).toContain("https://e.test/current")
	expect(displayedAnswer).not.toMatch(/\$12|e\.test\/price|Zinc/)
	expect(answerToSave).toBe(displayedAnswer)
})

test("keep the current price and recommendation beside a checked, incomplete history", async () => {
	const mixedQuestion = "What does Copper cost today? Show the price history and recommend a next step."
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: mixedQuestion,
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\nThere were no earlier prices.\n\nReview your seat count.`,
	})
	// separate the past observation from the current Finding
	expect(displayedAnswer).toContain(currentPriceAnswer)
	expect(displayedAnswer).toContain("Review your seat count.")
	expect(displayedAnswer).not.toContain("no earlier prices")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).toMatch(/\$12[^\n]*https:\/\/e.test\/price/)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	"The entire record is here.",
	"Copper has remained at $21 since launch.",
	"It has always been $12.",
	"There was never another price.",
	"We can rule out any earlier amount.",
	"There are no other records.",
	"The archive begins and ends here.",
])("protect current evidence before a later overclaim: %s", async (unsupportedHistoryClaim) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 1,
		writerAnswer: `  ${currentPriceAnswer}\n\n${unsupportedHistoryClaim}\n\nReview your seat count.  `,
	})
	expect(displayedAnswer).toContain(currentPriceAnswer)
	expect(displayedAnswer).not.toContain(unsupportedHistoryClaim)
	expect(displayedAnswer).toContain("Review your seat count.")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(answerToSave).toBe(displayedAnswer)
})

test("distinguish a timeline of past events from a future release timeline", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Can you draft a timeline of the Copper launch?",
		topicMemoryCount: 12,
		writerAnswer: "It launched in 2019. Those are all the records.",
	})
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).not.toContain("2019")
	expect(answerToSave).toBe(displayedAnswer)
})

test("keep the cited current clause and advice without copying invented dates or wrong citations", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Trace the price history, give the current price and recommend next steps.",
		topicMemoryCount: 12,
		writerAnswer:
			"Copper cost $7 in 2019. It rose to $21 in 2021. Copper was $12 and now costs $21 [Current](https://e.test/current). It costs $21 [Wrong](https://e.test/price). Check seat count.",
	})
	expect(displayedAnswer).not.toMatch(/2019|2021|Wrong|\$7/)
	expect(displayedAnswer).toMatch(/\$21 per seat[^\n]*https:\/\/e.test\/current/)
	expect(displayedAnswer).toContain("Check seat count.")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(answerToSave).toBe(displayedAnswer)
})

test("keep the Finding's unit and reject an invented price on a mixed request", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Give the current price and earlier records.",
		topicMemoryCount: 1,
		writerAnswer:
			"Copper costs seven dollars [Source](https://e.test/current). Copper costs $21 per year [Source](https://e.test/current).",
	})
	expect(displayedAnswer).not.toMatch(/seven dollars|per year/)
	expect(displayedAnswer).toContain("$21 per seat")
	expect(displayedAnswer).toBe(answerToSave)
})

test("keep the current citation when a mixed answer joins both prices and observation dates", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "What does Copper cost now? Include the earlier price and recommend next steps.",
		topicMemoryCount: 12,
		writerAnswer:
			"Copper now costs $21 per seat [Source](https://e.test/current), found in 2026, while an earlier record listed $12.\n\nConfirm the seat count before renewing.",
	})
	expect(displayedAnswer).toMatch(/\$21 per seat[^\n]*https:\/\/e.test\/current/)
	expect(displayedAnswer).toContain("Confirm the seat count")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).toBe(answerToSave)
})

test("keep the condition when recommending an action in a mixed reply", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "What does Copper cost now? Give its price history and recommend a next step.",
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\nIf the price increases, contact the provider.`,
	})
	expect(displayedAnswer).toMatch(/If the price increases[^.]*contact the provider/i)
	expect(displayedAnswer).toContain("Other records may exist")
	expect(answerToSave).toBe(displayedAnswer)
})

test("retain a recommendation after an amount and before its historical explanation", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "What does Copper cost now? Include the price history and recommend next steps.",
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\nIf you use $21 for your budget, check the invoice, since the records differ.`,
	})
	expect(displayedAnswer).toContain("If you use $21 for your budget")
	expect(displayedAnswer).toContain("Check the invoice.")
	expect(displayedAnswer).toContain(currentPriceAnswer)
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).toBe(answerToSave)
})

test.each([
	["Add the pricing page as a Source and follow it for changes.", "Add the pricing page"],
	["Next step, check the price page — the records list $12 and $21.", "Check the price page."],
	["My own advice is this: set a reminder to check the pricing page.", "Set a reminder"],
	["My advice given these records: set a price alert.", "Set a price alert."],
])("keep separate advice from a mixed response with a lead-in — %s", async (writerAdvice, expectedAdvice) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "What does Copper cost now? Include the price history and recommend next steps.",
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\n${writerAdvice}`,
	})
	// keep the action without taking the writer's historical explanation
	expect(displayedAnswer).toContain(expectedAdvice)
	expect(displayedAnswer).not.toContain("the records list")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).toBe(answerToSave)
})

test("never pass a past price written in words through an unverified recommendation", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Give the current price and its history and recommend a plan.",
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\nI recommend Copper because it charged twenty dollars at launch.`,
	})
	// offer a check against the current source without endorsing the claim
	expect(displayedAnswer).not.toContain("twenty dollars")
	expect(displayedAnswer).toContain("confirm the price")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).toBe(answerToSave)
})

test.each([
	"I do not recommend this: use an outdated quote to renew.",
	"Don't do this:\nUse the old quote to renew.",
	"I advise against this — use a quote to renew.",
	"Use the last quote to renew, but only if you can verify it.",
	"Use the quote to renew, provided that the price stays the same.",
])("never reverse the meaning of qualified advice — %s", async (qualifiedAdvice) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "What does Copper cost now? Explain its history and recommend a next step.",
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\n${qualifiedAdvice}`,
	})
	expect(displayedAnswer).not.toContain("quote to renew")
	expect(displayedAnswer).toContain("confirm the price")
	expect(displayedAnswer).toBe(answerToSave)
})

test("speak only a short mixed answer without reading links", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "What does Copper cost now? Trace its history and recommend next steps.",
		topicMemoryCount: 12,
		isSpoken: true,
		writerAnswer: "Copper now costs $21. Check seat count. See https://e.test/current.",
	})
	expect(displayedAnswer).toContain("$21")
	expect(displayedAnswer).not.toMatch(/https?:|Check seat/)
	expect(displayedAnswer).toContain("search")
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([0, 1, 12])("keep an unsupported statement out of a plan with %i memories", async (topicMemoryCount) => {
	// give the writer only an unsupported old price instead of any useful planning text
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Can you draft a timeline for the next release?",
		topicMemoryCount,
		writerAnswer: "Copper cost $7 in 2019.",
	})
	expect(displayedAnswer).not.toMatch(/\$|2019|other records|observed|history/i)
	expect(displayedAnswer).toContain("verify")
	expect(answerToSave).toEqual(displayedAnswer)
})

test.each([
	["The update shipped in June, with no more precise day given.", true],
	["The launch was in October (no more specific date was provided).", true],
	["We have the date, with no more exact time shown.", true],
	["No more release records exist.", false],
	["No more precise records are available.", false],
	["No more precise date is listed, and there are no earlier records.", false],
	["We first observed that record on 2026-10-02 and last observed it on 2026-11-18.", true],
	["I last saw this record on 2026-11-18.", true],
	["We first observed that record on **2026-10-02** and last observed it on **2026-11-18**.", true],
	["We first observed that record on **2026-10-02** and last observed it on **2026-11-19**.", false],
	["We first saw this record on _October 2, 2026_.", true],
	["We first observed this record on **2026-10-02** and no earlier records exist.", false],
	["We first observed this record on **2026-10-02**1.", false],
	["We first observed the record on October 2, 2026 and last observed it on November 18, 2026.", true],
	["I first saw that record on Oct 2, 2026.", true],
	["We last recorded this record on November 18, 2026.", true],
	["We first observed the record on October 2, 2026 and last observed it on November 19, 2026.", false],
	["We first observed the record on November 18, 2026.", false],
	["We first observed this record on October 2, 2026 and no other records exist.", false],
	["We first observed this record on October 2, 20260.", false],
	["We first observed that record on 2025-10-02.", false],
	["We first observed that record on 2026-10-02 and no earlier records exist.", false],
	["This is the first observed record.", false],
	["We saw the only record on 2026-10-02.", false],
] as const)(
	"distinguish a date or its precision from a claim about all records — %s",
	async (observationSentence, shouldKeepObservation) => {
		// keep an independent answer when the date statement claims too much
		const releaseAnswer = "The release is ready."
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: "Summarize the release and give its observation dates.",
			topicMemoryCount: 1,
			writerAnswer: `${releaseAnswer} ${observationSentence}`,
		})
		expect(displayedAnswer).toContain(releaseAnswer)
		expect(displayedAnswer.includes(observationSentence)).toBe(shouldKeepObservation)
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test.each([
	["https://e.test/price", true],
	["https://e.test/plan1", false],
	["https://e.test/unknown", false],
	["", false],
] as const)(
	"check the date of the referenced record when more than one was delivered — %s",
	async (recordUrl, shouldKeepDate) => {
		// give two records different dates and attach the reference to the date statement
		const observationStatement = "We first observed this record on 2026-10-02"
		const sourceLink = recordUrl ? ` [Source](${recordUrl})` : ""
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: "Summarize Copper and give the date of the observation.",
			topicMemoryCount: 2,
			writerAnswer: `Copper is ready. ${observationStatement}${sourceLink}.`,
		})
		expect(displayedAnswer.includes(observationStatement)).toBe(shouldKeepDate)
		expect(displayedAnswer).toContain("Copper is ready.")
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test("keep verified observation dates for two copies of one Topic Memory", async () => {
	// cite one claim grouped under both authorized IDs
	const observationSentence = "We first observed this record on 2026-10-02."
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Summarize Copper and give its observation dates.",
		topicMemoryCount: 1,
		shouldDuplicatePrice: true,
		writerAnswer: `Copper is ready. ${observationSentence}`,
	})
	expect(displayedAnswer).toContain(observationSentence)
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([
	["before 2020", false],
	["through January 2025", false],
	["before 2025-02-15", false],
	["after 2025", false],
	["between 2021 and 2024", false],
	["from 2025 through 2026", true],
	["in 2025", true],
	["in 2025 or in 2026", true],
	["in 2024 or in 2026", false],
	["in 2024 or 2026", false],
	["in 2024 or 2025", true],
	["2025 or 2026", true],
	["after 2023 and before 2025 or in 2026", false],
	["first observed in October 2026 and last observed in November 2026", true],
	["first seen in October 2026 and last seen in October 2026", false],
	["in 2025 and last recorded in 2026", true],
	["since March 2025", false],
	["after 2025-02-01 and before 2025-04-01", false],
	["before 2025-02-31", false],
	["through Feb 28, 2025", true],
	["since yesterday", false],
	["yesterday", false],
	["last week", false],
	["last month", false],
	["last year", true],
	["first observed last year", false],
	["last observed last month", true],
	["from last week", false],
	["from last year", true],
	["before last month", true],
	["before 2/3", false],
	["first observed in 2026", true],
	["last observed in 2025", false],
] as const)(
	"enforce the reader's date range %s even on a successful broader search",
	async (historyDateLimit, shouldIncludePrice) => {
		// anchor relative periods to a day after the recorded observations
		setSystemTime(new Date("2026-12-15T12:00:00Z"))
		for (const shouldSearchTopicMemories of [false, true]) {
			// reset the stream and persistence spies between the two independent turns
			mock.restore()
			// keep the same limit in automatic context, the stream and storage
			const { displayedAnswer, answerToSave, topicMemoryBackground } = await readTopicAnswer({
				question: `Show Copper price history ${historyDateLimit}.`,
				topicMemoryCount: 1,
				shouldSearchTopicMemories,
				writerAnswer: "The complete history is $12.",
			})
			expect(topicMemoryBackground.includes("$12")).toBe(shouldIncludePrice)
			expect(displayedAnswer.includes("$12")).toBe(shouldIncludePrice)
			expect(displayedAnswer).toContain("Other records may exist")
			expect(answerToSave).toBe(displayedAnswer)
		}
	},
)

test.each([
	["2026-10-02", true],
	["2026-10-03", true],
	["2026-10-04", false],
] as const)(
	"keep both alternatives when asking about today or yesterday on %s",
	async (questionDay, shouldIncludePrice) => {
		// move the question day across the same first observation
		setSystemTime(new Date(questionDay))
		const { displayedAnswer, answerToSave } = await readTopicAnswer({
			question: "What was first observed today or yesterday?",
			topicMemoryCount: 1,
			shouldSearchTopicMemories: true,
			writerAnswer: "These are all the observations.",
		})
		expect(displayedAnswer.includes("$12")).toBe(shouldIncludePrice)
		expect(displayedAnswer).toContain("Other records may exist")
		expect(answerToSave).toBe(displayedAnswer)
	},
)

test("preserve the Finding when a partial search precedes an ordinary answer", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 12,
		writerAnswer: currentPriceAnswer,
		shouldSearchTopicMemories: true,
	})
	expect(displayedAnswer).toBe(currentPriceAnswer)
	expect(answerToSave).toBe(displayedAnswer)
})

test("discard a false claim of completeness without dropping a cited answer", async () => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: currentPriceQuestion,
		topicMemoryCount: 12,
		writerAnswer: `${currentPriceAnswer}\n\nThis is the entire price history.`,
	})
	expect(displayedAnswer).toContain(currentPriceAnswer)
	expect(displayedAnswer).not.toContain("entire price history")
	expect(displayedAnswer).toContain("Other records may exist")
	expect(answerToSave).toBe(displayedAnswer)
})

test.each([0, 1, 12])("hold a genuine price history until checked with %i Topic Memories", async (topicMemoryCount) => {
	const { displayedAnswer, answerToSave } = await readTopicAnswer({
		question: "Trace the Copper price timeline.",
		topicMemoryCount,
		writerAnswer: "The price never changed. No earlier records exist.",
	})
	expect(displayedAnswer).toContain("Other records may exist")
	expect(displayedAnswer).not.toContain("never changed")
	expect(displayedAnswer).not.toContain("No earlier records")
	expect(answerToSave).toBe(displayedAnswer)
})

type ReadTopicAnswerOptions = {
	shouldDuplicatePrice?: boolean
	question: string
	topicMemoryCount: number
	writerAnswer: string
	priceFinding?: typeof currentPriceFinding
	additionalFindings?: (typeof currentPriceFinding)[]
	shouldSearchTopicMemories?: boolean
	isSpoken?: boolean
}

async function readTopicAnswer({
	shouldDuplicatePrice,
	question: chatQuestion,
	topicMemoryCount,
	writerAnswer,
	priceFinding,
	additionalFindings,
	shouldSearchTopicMemories,
	isSpoken: isSpokenChatTurn = false,
}: ReadTopicAnswerOptions): Promise<{ displayedAnswer: string; answerToSave: string; topicMemoryBackground: string }> {
	const priceSearchStep = [
		{
			type: "tool-call",
			toolCallId: "price",
			toolName: "searchTopicMemories",
			input: JSON.stringify({ query: "Copper", mode: "keyword" }),
		},
		toFinishStreamPart("tool-calls"),
	]
	const writerAnswerStep = [
		...toTextStreamParts("answer", [writerAnswer.slice(0, 9), writerAnswer.slice(9)]),
		toFinishStreamPart("stop"),
	]
	const chatReplyModel = toStepsModel(
		shouldSearchTopicMemories ? [priceSearchStep, writerAnswerStep] : [writerAnswerStep],
	)
	const { chatReply, topicMemoryBackground } = await startTopicAnswer({
		shouldDuplicatePrice,
		chatQuestion,
		topicMemoryCount,
		chatReplyModel,
		priceFinding,
		additionalFindings,
		isSpokenChatTurn,
	})
	// observe the save request after the real API stream finishes
	const saveChatTurnSpy = spyOn(chatTurns, "saveChatTurn").mockResolvedValue("saved-turn")
	const saveLinkPreviewsSpy = spyOn(linkPreviews, "saveLinkPreviews").mockResolvedValue(undefined)
	spyOn(suggestedReplySettings, "isSuggestedReplyOn").mockReturnValue(false)
	const chatApp = new Hono().post("/", (requestContext) =>
		streamChatTurn(requestContext, {
			loadedChatReply: Promise.resolve({ chatReply, agreementTokens: 0 }),
			userId: topicAccess.userId,
			page: { topicId: topicAccess.topicId },
			question: chatQuestion,
			attachments: [],
			isPersisted: true,
			isSpoken: isSpokenChatTurn,
			toolCalls: toEmptyChatTurnToolCalls(),
			analyticsProperties: TEST_ANALYTICS_PROPERTIES,
			litellmApiKey: "fixture",
			reservation: null,
		}),
	)
	// compare the displayed text with the completion and the save arguments
	const chatResponse = await chatApp.request("/", { method: "POST" })
	const answerLines = (await chatResponse.text())
		.trim()
		.split("\n")
		.map((answerLine) => chatReplyLine.parse(JSON.parse(answerLine)))
	const displayedAnswer = answerLines.map((answerLine) => (answerLine.type === "text" ? answerLine.text : "")).join("")
	// require one request to save a persistent turn
	expect(answerLines).toContainEqual({ type: "saved" })
	expect((await chatReply.completion).text).toBe(displayedAnswer)
	expect(saveChatTurnSpy).toHaveBeenCalledTimes(1)
	expect(saveLinkPreviewsSpy).not.toHaveBeenCalled()
	// fail if the API discarded the answer on its last grant check
	const saveChatTurnOptions = saveChatTurnSpy.mock.calls[0]?.[0]
	if (!saveChatTurnOptions?.isPersisted) {
		throw Error("Chat turn was not persisted")
	}
	return { displayedAnswer, answerToSave: saveChatTurnOptions.answer, topicMemoryBackground }
}

type StartTopicAnswerOptions = {
	shouldDuplicatePrice?: boolean
	chatQuestion: string
	topicMemoryCount: number
	chatReplyModel: MockLanguageModelV4
	priceFinding?: typeof currentPriceFinding
	additionalFindings?: (typeof currentPriceFinding)[]
	canEditTopic?: boolean
	isSpokenChatTurn?: boolean
}

async function startTopicAnswer({
	shouldDuplicatePrice,
	chatQuestion,
	topicMemoryCount,
	chatReplyModel,
	priceFinding = currentPriceFinding,
	additionalFindings = [],
	canEditTopic = false,
	isSpokenChatTurn = false,
}: StartTopicAnswerOptions): Promise<{ chatReply: ChatReplyStream; topicMemoryBackground: string }> {
	const topicMemoryRows = Array.from({ length: topicMemoryCount }, (_unusedTopicMemory, topicMemoryIndex) =>
		topicMemoryIndex === 0
			? { ...toTestTopicMemory("price", "Copper costs $12 per seat.", 1), importance: 5 }
			: {
					...toTestTopicMemory(`plan${topicMemoryIndex}`, `Copper includes option ${topicMemoryIndex}.`, 0.8),
					firstSeenAt: new Date("2026-11-01Z"),
				},
	)
	// include a second Finding that supports the same price and date when testing grouping
	if (shouldDuplicatePrice) {
		topicMemoryRows.push({ ...toTestTopicMemory("duplicate", "Copper costs $12 per seat.", 1), importance: 5 })
	}
	// load the same authorized evidence for automatic context and each search
	spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({ topicMemoryRows, isPartial: false })
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
	const topicMemories = await loadChatTopicMemories({ ...topicAccess, question: chatQuestion, questionVector: [1, 0] })
	if (!topicMemories) {
		throw Error("Topic grant missing")
	}
	// exercise prompt assembly, the SDK stream, tool loop and completion together
	spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(
		toTestChatContext({ topicMemories, findings: [priceFinding, ...additionalFindings] }),
	)
	spyOn(aiModels, "chatModel").mockImplementation(() => chatReplyModel)
	const chatReply = await streamChatReply({
		...topicAccess,
		question: chatQuestion,
		history: [],
		isTopicOwner: canEditTopic,
		isSpoken: isSpokenChatTurn,
		proposeTopicEditTool: canEditTopic
			? tool({ inputSchema: z.object({}), execute: async () => "Preview" })
			: undefined,
		shouldReadTopicMemories: true,
	})
	if (!chatReply) {
		throw Error("Missing Topic reply")
	}
	return { chatReply, topicMemoryBackground: topicMemories.background }
}

test("deny text when access ends between step start and the first complete sentence", async () => {
	const accessRevokingModel = new MockLanguageModelV4({
		doStream: async () => {
			spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(false)
			return {
				stream: new ReadableStream({
					start(streamController) {
						for (const providerPart of [
							...toTextStreamParts("answer", ["First private sentence. ", "Second."]),
							toFinishStreamPart("stop"),
						]) {
							streamController.enqueue(providerPart as never)
						}
						streamController.close()
					},
				}),
			}
		},
	})
	// require a fresh grant even inside the positive cache window
	const { chatReply } = await startTopicAnswer({
		chatQuestion: currentPriceQuestion,
		topicMemoryCount: 0,
		chatReplyModel: accessRevokingModel,
	})
	await expect(chatReply.replyParts[Symbol.asyncIterator]().next()).rejects.toThrow("Topic access changed")
	await chatReply.completion.catch(() => null)
})

test.each([false, true])(
	"deliver the first checked sentence before completion with editing %s",
	async (canEditTopic) => {
		const releaseFinalSentence = Promise.withResolvers<void>()
		const sentFirstSentence = Promise.withResolvers<void>()
		const delayedReplyModel = new MockLanguageModelV4({
			doStream: async () => ({
				stream: new ReadableStream({
					async start(streamController) {
						// pause at a real sentence boundary without closing the provider stream
						streamController.enqueue({ type: "text-start", id: "answer" })
						streamController.enqueue({ type: "text-delta", id: "answer", delta: "Review the budget. " })
						sentFirstSentence.resolve()
						await releaseFinalSentence.promise
						streamController.enqueue({ type: "text-delta", id: "answer", delta: "Then schedule the release." })
						streamController.enqueue({ type: "text-end", id: "answer" })
						streamController.enqueue(toFinishStreamPart("stop") as never)
						streamController.close()
					},
				}),
			}),
		})
		// require a first sentence before the second exists
		const { chatReply } = await startTopicAnswer({
			chatQuestion: "Can you draft a release plan?",
			topicMemoryCount: 12,
			chatReplyModel: delayedReplyModel,
			canEditTopic,
		})
		const replyIterator = chatReply.replyParts[Symbol.asyncIterator]()
		const firstReplyPart = replyIterator.next()
		await sentFirstSentence.promise
		const earlySentence = await Promise.race([firstReplyPart, Bun.sleep(500).then(() => null)])
		releaseFinalSentence.resolve()
		const deliveredReplyParts = [
			(await firstReplyPart).value,
			...(await Array.fromAsync({ [Symbol.asyncIterator]: () => replyIterator })),
		]
		expect(earlySentence?.value).toMatchObject({ type: "text", text: "Review the budget." })
		expect(deliveredReplyParts.map((replyPart) => replyPart.text).join("")).toBe((await chatReply.completion).text)
	},
)
