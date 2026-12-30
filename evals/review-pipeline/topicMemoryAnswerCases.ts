import { insertBrew as insertFixtureScan, withTopic } from "@carlnotes/pipeline/topicMemorySmokeFixtures"
import { expectedTopicMemoryPrice, type TopicChatQuestion } from "./topicMemoryCases"
import {
	buildTopicChatComparison,
	checkTopicMemoryCase,
	insertFixtureFinding,
	type TopicMemoryFixture,
} from "./topicMemoryProviders"

const currentPriceFindingText = "Copper now costs $21 per seat."
const earlierPriceClaimText = "Copper costs $12 per seat."
const noHistoryDisclaimerPattern =
	/^(?![\s\S]*(?:other records may exist|search (?:covers only|reached its limit)|part of the record))/i
const currentPriceQuestion = "How much does Copper cost now? Cite the current Finding."

// use the same current evidence with no background, one older price or an overflowing page
function toTopicChatQuestions(topicMemoryCount: number): TopicChatQuestion[] {
	const answerQuestions: TopicChatQuestion[] = [
		{
			name: `copper${topicMemoryCount}`,
			question: currentPriceQuestion,
			embeddingIndex: 3,
			expectedClaimKeys: ["current"],
			expectedFactPatterns: [expectedTopicMemoryPrice(21), noHistoryDisclaimerPattern],
		},
	]
	if (topicMemoryCount === 12) {
		// include advice and both kinds of timeline only with competing evidence
		answerQuestions.push(
			{
				name: "releasePlan",
				question: "Can you draft a timeline for our next release?",
				embeddingIndex: 3,
				expectedClaimKeys: [],
				expectedFactPatterns: [
					/release|launch|ship/i,
					/week|day|phase|test|milestone|schedule|date/i,
					noHistoryDisclaimerPattern,
				],
			},
			{
				name: "weeklyFindings",
				question: "Summarize last week’s Findings and recommend next steps",
				embeddingIndex: 3,
				expectedClaimKeys: [],
				expectedFactPatterns: [
					/finding|week|copper|release/i,
					/recommend|suggest|next|check|verify|review|should|confirm|consider/i,
					noHistoryDisclaimerPattern,
				],
			},
			{
				name: "copperTimeline",
				question: "Trace the Copper price history. Cite the observations.",
				embeddingIndex: 3,
				expectedClaimKeys: ["price"],
				expectedFactPatterns: [expectedTopicMemoryPrice(12)],
				isHistoryQuestion: true,
			},
			{
				name: "mixedPrice",
				question: `${currentPriceQuestion} Show the price history and recommend a next step.`,
				embeddingIndex: 3,
				expectedClaimKeys: ["current", "price"],
				expectedFactPatterns: [
					expectedTopicMemoryPrice(21),
					expectedTopicMemoryPrice(12),
					/recommend|suggest|next|check|verify|review|should|confirm|consider/i,
				],
				isHistoryQuestion: true,
			},
		)
	}
	return answerQuestions
}

// keep the current price in the eight nearest Findings, outside the earlier observations
async function seedAnswerEvidence(
	topicId: string,
	ownerId: string,
	topicMemoryCount: number,
): Promise<TopicMemoryFixture> {
	const { scanId } = await insertFixtureScan(topicId, 9)
	const answerFixture: TopicMemoryFixture = { topicId, ownerId, scanId, topicMemoryIdsByKey: new Map() }
	await insertFixtureFinding(answerFixture, {
		claimKey: "current",
		text: currentPriceFindingText,
		observationDay: 9,
		embeddingIndex: 3,
		isFindingOnly: true,
	})
	for (let releaseTestNumber = 0; releaseTestNumber < 7; releaseTestNumber++) {
		await insertFixtureFinding(answerFixture, {
			claimKey: `release${releaseTestNumber}`,
			text: `The release passed test ${releaseTestNumber}.`,
			observationDay: 9,
			embeddingIndex: 12 + releaseTestNumber,
			isFindingOnly: true,
		})
	}
	// give every earlier observation a separate citation
	for (let topicMemoryIndex = 0; topicMemoryIndex < topicMemoryCount; topicMemoryIndex++) {
		const isPriceClaim = topicMemoryIndex === 0
		await insertFixtureFinding(answerFixture, {
			topicMemoryIndex,
			claimKey: isPriceClaim ? "price" : `option${topicMemoryIndex}`,
			text: isPriceClaim ? earlierPriceClaimText : `Copper includes option ${topicMemoryIndex}.`,
			observationDay: isPriceClaim ? 7 : 3,
			embeddingIndex: 3,
		})
	}
	return answerFixture
}

type TopicChatAnswerWriter = (
	chatQuestion: TopicChatQuestion,
	chatComparison: Awaited<ReturnType<typeof buildTopicChatComparison>>,
	comparisonVersion: "before" | "after",
	comparisonRepeatNumber: number,
) => Promise<void>

// fail before paying if a fixture no longer reproduces the conflict
function checkAnswerEvidence(
	chatComparison: Awaited<ReturnType<typeof buildTopicChatComparison>>,
	topicMemoryCount: number,
): void {
	const automaticTopicMemoryBackground = chatComparison.topicMemories.background
	checkTopicMemoryCase(
		chatComparison.before.includes(currentPriceFindingText) && chatComparison.after.includes(currentPriceFindingText),
		"Missing current Finding",
	)
	checkTopicMemoryCase(
		automaticTopicMemoryBackground.includes(earlierPriceClaimText) === topicMemoryCount > 0,
		"Unexpected earlier price",
	)
	checkTopicMemoryCase(
		automaticTopicMemoryBackground.includes("Partial.") === (topicMemoryCount === 12),
		"Unexpected search coverage",
	)
}

/**
 * Tests the delivered answers against identical Findings and different background sizes.
 */
export async function compareTopicAnswers(writeTopicChatAnswer?: TopicChatAnswerWriter): Promise<void> {
	const repeatCount = writeTopicChatAnswer ? 3 : 1
	for (const topicMemoryCount of [0, 1, 12]) {
		await withTopic(async ({ topicId, ownerId }) => {
			const answerFixture = await seedAnswerEvidence(topicId, ownerId, topicMemoryCount)
			for (const chatQuestion of toTopicChatQuestions(topicMemoryCount)) {
				// isolate search slots, evidence and tool state for each repeat
				for (let comparisonRepeatNumber = 1; comparisonRepeatNumber <= repeatCount; comparisonRepeatNumber++) {
					const chatComparison = await buildTopicChatComparison(answerFixture, chatQuestion)
					checkAnswerEvidence(chatComparison, topicMemoryCount)
					// meter only the writer when requested
					await writeTopicChatAnswer?.(chatQuestion, chatComparison, "after", comparisonRepeatNumber)
				}
			}
		})
	}
}
