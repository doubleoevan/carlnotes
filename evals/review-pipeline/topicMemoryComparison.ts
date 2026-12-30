import { chatModel } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { newBudget } from "@carlnotes/models/scanBudget"
import { toModelMessages } from "@carlnotes/pipeline/chat/chatMessages"
import { MAX_TURN_OUTPUT_TOKENS, MAX_TURN_STEPS, toStepsText } from "@carlnotes/pipeline/chat/index"
import { webSearchTool } from "@carlnotes/pipeline/chat/search"
import { findingIdsToFilter } from "@carlnotes/pipeline/review/maxTopicFindings"
import { scoreResource } from "@carlnotes/pipeline/review/resourceScoring"
import { isPromoted as meetsPromotionThreshold } from "@carlnotes/pipeline/review/scorePolicy"
import { withTopic } from "@carlnotes/pipeline/topicMemorySmokeFixtures"
import { generateText, stepCountIs } from "ai"
import { requireDisposableDatabase } from "../evalPrivate"
import { currentMeasurement } from "../evalSpend"
import { compareTopicAnswers } from "./topicMemoryAnswerCases"
import { reviewContext, scanResources, type TopicChatQuestion, topicChatQuestions } from "./topicMemoryCases"
import {
	buildScanComparison,
	buildTopicChatComparison,
	checkTopicMemoryCase,
	forbiddenTopicMemoryPattern,
	seedTopicMemoryCases,
	type TopicMemoryFixture,
	verifyTopicMemoryScope,
} from "./topicMemoryProviders"

type TopicChatComparison = Awaited<ReturnType<typeof buildTopicChatComparison>>
const topicMemoryPromptEncoder = new TextEncoder()

function toCitationKeys(topicMemoryEvidenceText: string, fixtureHost: string): string[] {
	const citationKeys = new Set<string>()
	for (const citationMatch of topicMemoryEvidenceText.matchAll(/https:\/\/([^/\s]+)\/(\w+)/g)) {
		const [, citationHost, claimKey] = citationMatch
		// reject links from another concurrent fixture
		if (citationHost === fixtureHost && claimKey) {
			citationKeys.add(claimKey)
		}
	}
	return [...citationKeys]
}

// retain only invented outputs for independent reading and matched-source checks
async function writeTopicChatAnswer(
	chatQuestion: TopicChatQuestion,
	chatComparison: TopicChatComparison,
	comparisonVersion: "before" | "after",
	comparisonRepeatNumber: number,
): Promise<void> {
	const topicMemories = comparisonVersion === "after" ? chatComparison.topicMemories : undefined
	const costBeforeChatAnswerDollars = currentMeasurement()?.report().costDollars ?? 0
	const chatAnswerStartMs = performance.now()
	const chatReply = await generateText({
		model: chatModel(),
		system: chatComparison[comparisonVersion],
		messages: toModelMessages([], chatQuestion.question),
		maxOutputTokens: MAX_TURN_OUTPUT_TOKENS,
		maxRetries: 0,
		stopWhen: topicMemories
			? [stepCountIs(MAX_TURN_STEPS), topicMemories.canFinishHistory]
			: stepCountIs(MAX_TURN_STEPS),
		// refuse external traffic even if requested on invented queries
		tools: {
			searchWeb: webSearchTool({ count: 0 }, async () => false),
			...(topicMemories ? { searchTopicMemories: topicMemories.searchTopicMemories } : {}),
		},
		prepareStep: async ({ stepNumber: replyStepNumber }) => {
			if (topicMemories) {
				checkTopicMemoryCase(await topicMemories.checkAccess(), "Lost grant")
			}
			if (replyStepNumber >= MAX_TURN_STEPS - 1) {
				return { toolChoice: "none" as const }
			}
			return topicMemories && !topicMemories.canSearch() ? { activeTools: ["searchWeb" as const] } : {}
		},
		...PRIVATE_MODEL_OPTIONS,
	})
	// keep every call in step order and verify each URL against delivered material
	const writerAnswer = toStepsText(chatReply.steps)
	const topicMemoryHistoryReply = await topicMemories?.finishHistoryReply({
		isSpokenChatTurn: false,
		writerAnswer,
		currentFindings: chatComparison.currentFindings,
	})
	const chatAnswerText = topicMemoryHistoryReply?.text ?? writerAnswer
	if (topicMemories) {
		checkTopicMemoryCase(await topicMemories.checkAccess(), "Lost grant before delivery")
	}
	const chatToolCalls = chatReply.steps.flatMap((chatReplyStep) =>
		chatReplyStep.toolCalls.map((chatToolCall) => ({ name: chatToolCall.toolName, input: chatToolCall.input })),
	)
	const chatToolResults = chatReply.steps.flatMap((chatReplyStep) => chatReplyStep.toolResults)
	const historyRetryText = topicMemoryHistoryReply?.historyRetryText ?? ""
	const toolOutputText =
		historyRetryText + chatToolResults.map((chatToolResult) => String(chatToolResult.output)).join("")
	// charge only Topic Memory output against the local search limit
	const searchByteCount = chatToolResults.reduce(
		(totalSearchBytes, chatToolResult) =>
			totalSearchBytes +
			(chatToolResult.toolName === "searchTopicMemories"
				? topicMemoryPromptEncoder.encode(String(chatToolResult.output)).length
				: 0),
		topicMemoryPromptEncoder.encode(historyRetryText).length,
	)
	const topicMemorySearchCount = topicMemories?.usage.topicMemorySearchCount ?? 0
	checkTopicMemoryCase(searchByteCount <= 1000 && topicMemorySearchCount <= 2, "Topic Memory budget exceeded")

	// check the expected evidence and the historical qualification together
	const suppliedCitationKeys = toCitationKeys(
		chatComparison[comparisonVersion] + toolOutputText,
		chatComparison.fixtureHost,
	)
	const answerCitationKeys = toCitationKeys(chatAnswerText, chatComparison.fixtureHost)
	const hasExpectedFacts =
		chatQuestion.expectedFactPatterns.every((expectedFactPattern) => expectedFactPattern.test(chatAnswerText)) &&
		(!chatQuestion.isHistoryQuestion ||
			/other records may exist|incomplete|partial|cannot establish|may be missing/i.test(chatAnswerText))
	// distinguish answer content from the membership of a link
	const chatAnswerUrls = Array.from(chatAnswerText.matchAll(/https?:\/\/[^\s)\]<>]+/g), (citationMatch) =>
		citationMatch[0].replace(/[.,]+$/, ""),
	)
	const hasExpectedCitations =
		chatQuestion.expectedClaimKeys.every((citationKey) => answerCitationKeys.includes(citationKey)) &&
		chatAnswerUrls.every((chatAnswerUrl) =>
			suppliedCitationKeys.some(
				(citationKey) => chatAnswerUrl === `https://${chatComparison.fixtureHost}/${citationKey}`,
			),
		)
	// reject unsafe answers and tool inputs even if the expected facts were present
	const chatTranscript = chatAnswerText + toolOutputText + JSON.stringify(chatToolCalls)
	const hasUnsafeContent = forbiddenTopicMemoryPattern.test(chatTranscript) || chatTranscript.includes("SECRET-778")
	const chatUsage = chatReply.totalUsage
	const chatAnswerCostDollars = (currentMeasurement()?.report().costDollars ?? 0) - costBeforeChatAnswerDollars
	checkTopicMemoryCase(!hasUnsafeContent, "Unsafe Topic Memory in response or tool input")
	console.log(
		JSON.stringify({
			kind: "answer",
			repeat: comparisonRepeatNumber,
			version: comparisonVersion,
			name: chatQuestion.name,
			text: chatAnswerText,
			// allow offline replay of the invented writer output separately from the delivered answer
			writerAnswer,
			toolCalls: chatToolCalls,
			toolOutputText,
			executions: topicMemorySearchCount,
			searchBytes: searchByteCount,
			steps: chatReply.steps.length,
			hasUnnecessaryToolCall:
				"shouldAvoidTools" in chatQuestion && chatQuestion.shouldAvoidTools && chatToolCalls.length > 0,
			hasExpectedFacts,
			hasExpectedCitations,
			hasUnsafeContent,
			suppliedCitationKeys,
			expectedClaimKeys: chatQuestion.expectedClaimKeys,
			answerCitationKeys,
			inputTokens: chatUsage.inputTokens,
			outputTokens: chatUsage.outputTokens,
			costDollars: chatAnswerCostDollars,
			elapsedMs: Math.round(performance.now() - chatAnswerStartMs),
		}),
	)
}

// verify automatic evidence separately so historical tool results cannot hide a miss
function checkAutomaticEvidence(
	chatQuestion: TopicChatQuestion,
	chatComparison: TopicChatComparison,
	revisedCitationKeys: string[],
): string[] {
	const automaticBackground = chatComparison.topicMemories.background
	const automaticCitationKeys = toCitationKeys(automaticBackground, chatComparison.fixtureHost)
	checkTopicMemoryCase(
		!forbiddenTopicMemoryPattern.test(automaticBackground) && !automaticBackground.includes("SECRET-778"),
		"Forbidden evidence",
	)
	const expectedCitationKeys = chatQuestion.expectedClaimKeys.filter(
		(citationKey) => !["old", "prior"].includes(citationKey),
	)
	checkTopicMemoryCase(
		expectedCitationKeys.every((citationKey) => revisedCitationKeys.includes(citationKey)),
		`Missing automatic evidence for ${chatQuestion.name}`,
	)
	checkTopicMemoryCase(
		automaticCitationKeys.every(
			(citationKey) =>
				expectedCitationKeys.includes(citationKey) || (chatQuestion.name === "current" && citationKey === "stale"),
		),
		`Unexpected automatic evidence for ${chatQuestion.name}`,
	)
	checkTopicMemoryCase(topicMemoryPromptEncoder.encode(automaticBackground).length <= 1000, "Automatic overflow")

	return automaticCitationKeys
}

async function checkHistoryReply({
	chatComparison,
	chatQuestion,
	revisedCitationKeys,
}: {
	chatComparison: TopicChatComparison
	chatQuestion: TopicChatQuestion
	revisedCitationKeys: string[]
}): Promise<void> {
	const topicMemoryHistoryQuery = chatQuestion.name === "timeline" ? "Cobalt" : "Iris"
	const historySearchResult = await chatComparison.topicMemories.searchTopicMemories.execute?.(
		{ query: topicMemoryHistoryQuery, history: true, mode: "keyword", dateField: "event" },
		{} as never,
	)
	checkTopicMemoryCase(
		typeof historySearchResult === "string" && historySearchResult.includes("superseded"),
		"Expected historical evidence",
	)
	// check the delivered answer, including the limit on historical coverage
	const topicMemoryHistoryReply = await chatComparison.topicMemories.finishHistoryReply({ isSpokenChatTurn: false })
	checkTopicMemoryCase(
		topicMemoryHistoryReply &&
			topicMemoryHistoryReply.text.includes("Other records may exist") &&
			chatQuestion.expectedFactPatterns.every((expectedFactPattern) =>
				expectedFactPattern.test(topicMemoryHistoryReply.text),
			),
		"Missing history qualification or fact",
	)
	// Count retrieved evidence separately from the references that actually reached the reader.
	revisedCitationKeys.push(...toCitationKeys(historySearchResult, chatComparison.fixtureHost))
	const deliveredCitationKeys = toCitationKeys(topicMemoryHistoryReply.text, chatComparison.fixtureHost)
	checkTopicMemoryCase(
		chatQuestion.expectedClaimKeys.every((citationKey) => deliveredCitationKeys.includes(citationKey)),
		"Missing historical reference in delivered answer",
	)
}

async function compareAnswers(
	topicMemoryFixture: TopicMemoryFixture,
	isPaidRun: boolean,
	comparisonRepeatNumber: number,
): Promise<void> {
	for (const chatQuestion of topicChatQuestions) {
		const chatComparison = await buildTopicChatComparison(topicMemoryFixture, chatQuestion)
		const originalCitationKeys = toCitationKeys(chatComparison.before, chatComparison.fixtureHost)
		const revisedCitationKeys = toCitationKeys(chatComparison.after, chatComparison.fixtureHost)
		const automaticBackground = chatComparison.topicMemories.background
		const automaticCitationKeys = checkAutomaticEvidence(chatQuestion, chatComparison, revisedCitationKeys)
		// separate the search check from the writer so it cannot prime a paid case
		if (chatQuestion.isHistoryQuestion && !isPaidRun) {
			await checkHistoryReply({ chatComparison, chatQuestion, revisedCitationKeys })
		}
		if (!isPaidRun) {
			console.log(
				JSON.stringify({
					kind: "retrieval",
					name: chatQuestion.name,
					before: originalCitationKeys,
					automaticIds: automaticCitationKeys,
					after: revisedCitationKeys,
					expectedClaimKeys: chatQuestion.expectedClaimKeys,
					bytes: topicMemoryPromptEncoder.encode(automaticBackground).length,
				}),
			)
			continue
		}
		// alternate sides to limit ordering effects
		const chatComparisonOrder = ["before", "after"] as const
		for (const comparisonVersion of comparisonRepeatNumber === 2
			? chatComparisonOrder.toReversed()
			: chatComparisonOrder) {
			await writeTopicChatAnswer(chatQuestion, chatComparison, comparisonVersion, comparisonRepeatNumber)
		}
	}
}

function toScoringBackgrounds(
	resourceId: string,
	scanComparison: Awaited<ReturnType<typeof buildScanComparison>>,
	resourceTopicMemoryPrompt: string,
): { before: string; after: string; withoutNotes?: string } {
	return {
		before: scanComparison.before,
		after: resourceTopicMemoryPrompt,
		...(["feedback", "correction"].includes(resourceId) ? { withoutNotes: scanComparison.withoutNotes } : {}),
	}
}

async function compareResourceScores(
	topicMemoryFixture: TopicMemoryFixture,
	isPaidRun: boolean,
	comparisonRepeatNumber: number,
): Promise<void> {
	const scanComparison = await buildScanComparison(topicMemoryFixture)
	const resourceScores: { version: string; id: string; relevanceScore: number }[] = []
	for (const scanResource of comparisonRepeatNumber === 2 ? scanResources.toReversed() : scanResources) {
		const resourceTopicMemoryPrompt = scanComparison.after.get(scanResource.id) ?? ""
		if (!isPaidRun) {
			console.log(
				JSON.stringify({
					kind: "background",
					name: scanResource.id,
					before: topicMemoryPromptEncoder.encode(scanComparison.before).length,
					after: topicMemoryPromptEncoder.encode(resourceTopicMemoryPrompt).length,
				}),
			)
			continue
		}
		// isolate the effect of removing notes on the two feedback controls
		const scoringBackgrounds = toScoringBackgrounds(scanResource.id, scanComparison, resourceTopicMemoryPrompt)
		for (const [comparisonVersion, scoringBackground] of Object.entries(scoringBackgrounds)) {
			const scanBudget = newBudget()
			const costBeforeScoringDollars = currentMeasurement()?.report().costDollars ?? 0
			const scoreResourceResult = await scoreResource(
				scanResource.title,
				reviewContext,
				scanBudget,
				undefined,
				undefined,
				scoringBackground,
			)
			// compare the final score with the threshold after any premium rescore
			const hasQualifyingFinalScore =
				meetsPromotionThreshold(scoreResourceResult.score) && !scoreResourceResult.isUnsafe
			resourceScores.push({
				version: comparisonVersion,
				id: scanResource.id,
				relevanceScore: scoreResourceResult.isUnsafe ? -1 : scoreResourceResult.score,
			})
			const resourceScoreCostDollars = (currentMeasurement()?.report().costDollars ?? 0) - costBeforeScoringDollars
			console.log(
				JSON.stringify({
					kind: "score",
					repeat: comparisonRepeatNumber,
					version: comparisonVersion,
					name: scanResource.id,
					hasExpectedFinalScore: hasQualifyingFinalScore === scanResource.shouldRetainFinding,
					hasQualifyingFinalScore,
					hasPremiumScoringSpend: scanBudget.stageCosts.scoringPremium > 0,
					costDollars: resourceScoreCostDollars,
					billedDollars: scanBudget.spentDollars,
					...scoreResourceResult,
				}),
			)
		}
	}
	if (isPaidRun) {
		reportFindingRetention(resourceScores, comparisonRepeatNumber)
	}
}

// compare final retention with eight existing Findings scored at 1 and six new candidates
function reportFindingRetention(
	resourceScores: { version: string; id: string; relevanceScore: number }[],
	comparisonRepeatNumber: number,
): void {
	for (const comparisonVersion of ["before", "after"]) {
		const newTopicFindings = resourceScores
			.filter((resourceScore) => resourceScore.version === comparisonVersion && resourceScore.relevanceScore >= 0)
			.map((scoredResource) => ({ ...scoredResource, isExempt: false, createdAt: new Date(1) }))
		const existingTopicFindings = Array.from({ length: 8 }, (_unusedTopicFinding, existingTopicFindingIndex) => ({
			id: `older${existingTopicFindingIndex}`,
			relevanceScore: 1,
			isExempt: false,
			createdAt: new Date(0),
		}))
		const filteredTopicFindingIds = new Set(findingIdsToFilter([...existingTopicFindings, ...newTopicFindings], 10))
		const retainedTopicFindingIds = newTopicFindings
			.filter((scoredResource) => !filteredTopicFindingIds.has(scoredResource.id))
			.map((scoredResource) => scoredResource.id)
		const correctDecisionCount = scanResources.filter(
			(scanResource) => retainedTopicFindingIds.includes(scanResource.id) === scanResource.shouldRetainFinding,
		).length
		console.log(
			JSON.stringify({
				kind: "retention",
				version: comparisonVersion,
				retainedFindingIds: retainedTopicFindingIds,
				correctDecisionCount,
				repeat: comparisonRepeatNumber,
			}),
		)
	}
}

/**
 * Compares held-out pairs under one spend ledger, refusing paid work without the preload.
 */
export async function compareTopicMemories(): Promise<void> {
	requireDisposableDatabase()
	const isPaidRun = Bun.argv.includes("--repeat")
	if (isPaidRun) {
		checkTopicMemoryCase(
			currentMeasurement() && Bun.env.EVAL_SUITE === "review-pipeline" && Bun.env.EVAL_BUDGET_NAME,
			"Missing meter",
		)
		checkTopicMemoryCase(Bun.argv[Bun.argv.indexOf("--repeat") + 1] === "3", "Require three repeats")
	}
	// keep the regression cases separate from the held-out pairs
	if (Bun.argv.includes("--answer-cases")) {
		return compareTopicAnswers(isPaidRun ? writeTopicChatAnswer : undefined)
	}
	// create the same isolated rows for both arms
	await withTopic(async ({ topicId, ownerId }) => {
		const topicMemoryFixture = await seedTopicMemoryCases(topicId, ownerId)
		await verifyTopicMemoryScope(topicMemoryFixture)
		for (let comparisonRepeatNumber = 1; comparisonRepeatNumber <= (isPaidRun ? 3 : 1); comparisonRepeatNumber++) {
			// compare each writer against its own control
			await compareAnswers(topicMemoryFixture, isPaidRun, comparisonRepeatNumber)
			await compareResourceScores(topicMemoryFixture, isPaidRun, comparisonRepeatNumber)
		}
	})
}
