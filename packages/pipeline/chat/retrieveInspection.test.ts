import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectionProviders, type ProviderCredential } from "@carlnotes/contracts/inspectionProviders"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toStoredJson,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as inspectionChat from "@carlnotes/db/inspectionChat"
import { SECURITY_CHAT_ALIAS } from "@carlnotes/models/inspectionModelAliases"
import * as litellmProxy from "@carlnotes/models/litellmProxy"
import * as models from "@carlnotes/models/models"
import * as adapter from "@carlnotes/server/inspectionProviderProbe"
import { generateAttachmentContext, generateImageContext } from "../attach"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "./chatModelTestFixtures"
import { buildTopicChatPrompt } from "./chatPrompts"
import { type ChatReplyCompletion, streamChatReply } from "./index"
import { retrieveChatContext } from "./retrieve"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

const inspectedAt = "2026-12-09T12:00:00Z"
const reportCard = {
	score: 91,
	fixedCount: 2,
	dismissedCount: 1,
	severityCounts: { critical: 0, high: 1, medium: 0, low: 0 },
	subjects: [],
}

// Match the encrypted issue projection, with enough rows to reach beyond the first page.
function toIssueRow(index: number): unknown[] {
	return [
		String(index),
		toStoredText(`Issue ${index}`),
		"nPlusOneQuery",
		"databaseQueries",
		"open",
		"high",
		toStoredText("Repeated reads"),
		toStoredText("Read once"),
		toStoredText(`src/orders ${index}.ts`),
		toStoredText("listOrders"),
		4,
		7,
		5,
		"abc123",
		inspectedAt,
		false,
	]
}

function stubInspection(
	inspectionKind: InspectionKind,
	{
		canRead = true,
		isPublic = false,
		isPublished = true,
		rows = [],
		packageChanges = null,
	}: {
		isPublic?: boolean
		isPublished?: boolean
		canRead?: boolean
		rows?: unknown[][]
		packageChanges?: unknown
	} = {},
): SentQuery[] {
	// Read the same Topic and grant as the page and record every query for scope checks.
	spyOn(models, "embedVector").mockResolvedValue([1, 0])
	const visibility = isPublic ? "public" : "invite"
	return stubConnectionPool(({ text }) => {
		if (text.startsWith('select "name"')) {
			const topicSettingValues = ["weekly", null, null, "first", "UTC", visibility, [], 10]
			return [["Bean Market", "", ...topicSettingValues, inspectionKind, "inspection"]]
		}
		// a public Topic still needs a readable repository
		if (text.includes('inner join "topic_repositories"')) {
			return canRead ? [["beans", "market"]] : []
		}

		// The issues and the latest inspection's report.
		if (text.includes('from "inspection_findings"')) {
			return rows
		}
		if (text.includes('from "inspections"')) {
			return isPublished ? [[reportCard, inspectedAt, "abc123", toStoredJson(packageChanges)]] : []
		}

		// Every other read finds nothing.
		return []
	})
}

test("inspection chat ranks across pages, includes the report and fences issue text and file links", async () => {
	// The thirteenth issue is the only semantic match.
	const queries = stubInspection("performance", { rows: Array.from({ length: 31 }, (_, index) => toIssueRow(index)) })
	const embed = spyOn(models, "embedPrivateVectors").mockImplementation(async (texts) =>
		texts.map((text) => (text.startsWith("Issue 12\n") ? [1, 0] : [0, 1])),
	)
	const context = await retrieveChatContext("inspection-1", "What delays checkout?", "reader", false, {
		litellmApiKey: "fixture-key",
	})
	if (!context) {
		throw new Error("Missing inspection context")
	}
	// Check the exact context delivered to the chat model.
	const { prompt } = await buildTopicChatPrompt(context)

	// Only the selected issues reach the same data fence as scan findings.
	expect(prompt).toContain("Performance inspection of beans/market")
	expect(prompt).not.toContain("Brews: weekly")
	expect(prompt).not.toContain("You also have a searchWeb tool")
	expect(prompt).toContain("Report: 91% · 1 open")
	expect(prompt).toContain("https://github.com/beans/market/blob/abc123/src/orders%2012.ts#L4-L7")
	expect(prompt.indexOf("Issue 12")).toBeLessThan(prompt.indexOf("Issue 0"))
	expect(prompt.match(/Issue \d+\n/g)).toHaveLength(8)
	expect(prompt).toMatch(/<untrusted-data[^>]*>[^<]*Issue 12[^<]*<\/untrusted-data/)

	// The shortlist was embedded on the reader's key, and only the inspection tables were read.
	expect(embed.mock.calls[0]?.[0]).toHaveLength(24)
	expect(embed.mock.calls[0]?.[1].litellmApiKey).toBe("fixture-key")
	expect(queries.some((q) => q.text.includes('from "findings"'))).toBe(false)
	expect(queries.find((q) => q.text.includes('from "inspection_findings"'))?.values).toContain("inspection-1")
})

test("an unavailable grant stops chat before any issues or reports are read", async () => {
	// A grant can disappear while the reader has chat open.
	const queries = stubInspection("quality", { canRead: false })
	expect(await retrieveChatContext("inspection-1", "What changed?", "reader", false)).toBeNull()
	const gate = queries.find((q) => q.text.includes('inner join "topic_repositories"'))
	expect(gate?.text).toContain('"revoked_at"')
	expect(gate?.values).toContain("reader")
	expect(
		queries.some((q) => q.text.includes('from "inspection_findings"') || q.text.includes('from "inspections"')),
	).toBe(false)
})

test("Tech Stack chat includes partial coverage and package evidence without private Fix Prompt guidance", async () => {
	// A legacy package change has no linked finding.
	const packageChange = {
		packageName: "eslint",
		installedPackageVersion: "8.47.0",
		latestStablePackageVersion: "10.16.0",
		packageVersionPublishedAt: inspectedAt,
		declaringWorkspacePaths: ["."],
		packageCallSites: [],
		packageChangeKinds: ["Deprecations"],
		packageChangeReason: "Release deprecated",
		packageChangeSummary: "Review the migration",
		packageEvidenceUrl: "https://example.com/release",
		packageChangeImpactScore: 1,
		isPackageMigrationPlanRequired: false,
	}
	const declaredPackageChange = {
		...packageChange,
		ecosystem: "maven",
		packageName: "com.example:order-kit",
		isDeclaredPackageVersion: true,
	}
	stubInspection("upgrades", {
		packageChanges: {
			rows: [packageChange, declaredPackageChange],
			incomplete: true,
			fixGuidanceByPackageChangeActionId: { first: "private guidance" },
		},
	})
	const context = await retrieveChatContext("inspection-1", "Which ESLint version?", "reader", false)
	expect(context?.inspectionBlock).toContain("Tech Stack inspection")
	expect(context?.inspectionBlock).toContain("Partial coverage")

	// a version with no lockfile to confirm it reads as declared
	expect(context?.inspectionBlock).toContain("eslint 8.47.0 · Deprecations")
	expect(context?.inspectionBlock).toContain("com.example:order-kit 8.47.0 (declared, with no lockfile) · Deprecations")
	expect(context?.inspectionBlock).toContain(packageChange.packageEvidenceUrl)
	expect(context?.inspectionBlock).not.toContain("private guidance")
})

test("Code Quality chat keeps exact file matches when issue embeddings fail", async () => {
	// Exercise the text fallback with an exact file suffix.
	stubInspection("quality", { rows: [toIssueRow(1), toIssueRow(5)] })
	spyOn(models, "embedPrivateVectors").mockRejectedValue(new Error("Embedding unavailable"))
	const context = await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, {
		litellmApiKey: "fixture-key",
	})
	const block = context?.inspectionBlock ?? ""
	expect(block).toContain("Code Quality inspection")
	expect(block.indexOf("Issue 5")).toBeLessThan(block.indexOf("Issue 1"))
})

test("a failed question embedding keeps exact matches and skips both vector reads", async () => {
	// The filename still identifies the issue without a semantic search.
	const queries = stubInspection("quality", { rows: [toIssueRow(1), toIssueRow(5)] })
	spyOn(models, "embedVector").mockRejectedValue(new Error("Embedding unavailable"))
	const embedPrivateVectorsSpy = spyOn(models, "embedPrivateVectors").mockResolvedValue([])
	const context = await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, {
		litellmApiKey: "fixture-key",
	})

	// A missing question vector cannot rank documentation or issue embeddings.
	expect(context?.inspectionBlock).toMatch(/Issue 5[\s\S]*Issue 1/)
	expect(context?.docsBlock).toBe("")
	expect(queries.some((query) => query.text.includes('from "docs_chunks"'))).toBe(false)
	expect(embedPrivateVectorsSpy).not.toHaveBeenCalled()
})

test("Security chat embeds neither the question nor its issues, and ranks the issues by exact terms", async () => {
	// Two issues, the second named by the question's file.
	stubInspection("security", { rows: [toIssueRow(1), toIssueRow(5)] })
	const embedPrivateVectorsSpy = spyOn(models, "embedPrivateVectors").mockResolvedValue([])
	const context = await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, {
		litellmApiKey: "fixture-key",
	})

	// The exact match ranks first, and no embedding call left the code.
	expect(context?.inspectionKind).toBe("security")
	expect(context?.inspectionBlock).toMatch(/Issue 5[\s\S]*Issue 1/)
	expect(models.embedVector).not.toHaveBeenCalled()
	expect(embedPrivateVectorsSpy).not.toHaveBeenCalled()

	// The context read outside a chat turn embeds nothing either.
	await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, { isChatTurn: false })
	expect(models.embedVector).not.toHaveBeenCalled()
})

// Claude Opus 5.5's prices, as the proxy lists them for the Security chat alias.
const SECURITY_CHAT_PRICES = {
	inputCostPerToken: 0.000004,
	cacheReadInputTokenCost: 0.0000002,
	cacheCreationInputTokenCost: 0.000005,
	outputCostPerToken: 0.00002,
}

// Stream one inspection Topic's reply from a fake model and return the model's arguments and the completion.
async function streamInspectionReply(
	inspectionKind: InspectionKind,
): Promise<{ chatModelArguments: unknown[]; completion: ChatReplyCompletion }> {
	// One issue, and a model that writes one sentence.
	stubInspection(inspectionKind, { rows: [toIssueRow(1)] })
	const chatModelSpy = spyOn(models, "chatModel").mockImplementation(() =>
		toStepsModel([[...toTextStreamParts("1", ["Rotate the key."]), toFinishStreamPart("stop")]]),
	)
	const completion = await toReplyCompletion()
	return { chatModelArguments: chatModelSpy.mock.calls[0] ?? [], completion }
}

// Stream a reply to one question and read it through, the way the chat does.
async function toReplyCompletion(): Promise<ChatReplyCompletion> {
	const chatReply = await streamChatReply({
		topicId: "inspection-1",
		question: "Explain 1.ts",
		history: [],
		userId: "reader",
		isTopicOwner: false,
		litellmApiKey: "fixture-key",
	})
	if (!chatReply) {
		throw new Error("Missing inspection reply")
	}
	for await (const _replyPart of chatReply.replyParts) {
		// Read every part so the completion resolves.
	}
	return chatReply.completion
}

test("a Security Topic's reply runs on the Security chat alias and prices its tokens at that alias's prices", async () => {
	// The proxy's Opus prices for the alias.
	const readModelPricesSpy = spyOn(litellmProxy, "readLiteLLMModelPrices").mockResolvedValue(SECURITY_CHAT_PRICES)
	const { chatModelArguments, completion } = await streamInspectionReply("security")

	// The fake model's 40 input and 12 output tokens cost the Opus prices.
	expect(chatModelArguments).toEqual([{ litellmApiKey: "fixture-key", inspectionKind: "security" }])
	expect(readModelPricesSpy).toHaveBeenCalledWith(SECURITY_CHAT_ALIAS)
	expect(completion.text).toBe("Rotate the key.")
	expect(completion.securityChatSpend?.totalTokens).toBe(52)
	expect(completion.securityChatSpend?.costDollars).toBeCloseTo(40 * 0.000004 + 12 * 0.00002, 9)
})

test("a Performance Topic's reply keeps the chat model and the chat rate", async () => {
	// No Security prices are read for another kind.
	const readModelPricesSpy = spyOn(litellmProxy, "readLiteLLMModelPrices").mockResolvedValue(SECURITY_CHAT_PRICES)
	const { chatModelArguments, completion } = await streamInspectionReply("performance")

	// The question was embedded, and the reply has no Security spend.
	expect(chatModelArguments).toEqual([{ litellmApiKey: "fixture-key", inspectionKind: "performance" }])
	expect(models.embedVector).toHaveBeenCalled()
	expect(readModelPricesSpy).not.toHaveBeenCalled()
	expect(completion.totalTokens).toBe(52)
	expect(completion.securityChatSpend).toBeUndefined()
})

test("a public customer Topic uses only exact matches, including before publication, and rechecks read access", async () => {
	// no documentation or user content enters an embedding call
	const queries = stubInspection("performance", {
		rows: [toIssueRow(1), toIssueRow(5)],
		isPublic: true,
		isPublished: false,
	})
	const embedPrivateVectorsSpy = spyOn(models, "embedPrivateVectors").mockResolvedValue([])
	const context = await retrieveChatContext("inspection-1", "Explain 5.ts", "reader", false, {
		isCustomerPaid: true,
		litellmApiKey: "unused",
	})
	if (!context) {
		throw new Error("Missing customer context")
	}
	expect(context.inspectionBlock).toMatch(/Issue 5[\s\S]*Issue 1/)
	// the exact matches require neither a docs query nor a candidate vector
	expect(context.inspectionBlock).toContain("No published inspection yet")
	expect((await buildTopicChatPrompt(context)).prompt).not.toContain("You also have a searchWeb tool")
	expect(queries.some((query) => query.text.includes('from "docs_chunks"'))).toBe(false)
	expect(models.embedVector).not.toHaveBeenCalled()
	expect(embedPrivateVectorsSpy).not.toHaveBeenCalled()

	// a reader who loses access cannot ask from the previous page
	stubInspection("performance", { canRead: false })
	expect(await retrieveChatContext("inspection-1", "why", "reader", false, { isCustomerPaid: true })).toBeNull()
})

for (const provider of inspectionProviders) {
	test(`typed, spoken, room and podcast replies stay on the ${provider} selection`, async () => {
		// stub only the grant and attempt writes below the real SDK
		stubInspection("performance", { rows: [toIssueRow(1), toIssueRow(5)], isPublic: true })
		const customerChat = {
			topicId: "inspection-1",
			ownerId: "owner",
			logicalCallId: "call",
			inspectionKind: "performance" as const,
			testedSelection: { provider, credentialVersion: 4, providerModelId: "approved", rates: SECURITY_CHAT_PRICES },
		}
		const reserveAttemptSpy = spyOn(inspectionChat, "reserveInspectionChatAttempt").mockResolvedValue({
			id: "attempt",
			credential: { provider } as ProviderCredential,
		})
		const settleAttemptSpy = spyOn(inspectionChat, "settleInspectionChatAttempt").mockResolvedValue()
		const invokeInspectionChatSpy = spyOn(adapter, "invokeInspectionChat").mockImplementation(
			async function* (chatInvocation) {
				// send structured output in two pieces with a separate usage frame
				const replyFragments = chatInvocation.body.response_format
					? ['{"speaker":"host",', '"answer":"Done"}']
					: ["Do", "ne"]
				for (const content of replyFragments) {
					yield { id: "response", choices: [{ index: 0, delta: { content }, finish_reason: null }] }
				}
				yield { id: "response", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }
				yield {
					id: "response",
					choices: [],
					usage: {
						prompt_tokens: 40,
						completion_tokens: 12,
						total_tokens: 52,
						prompt_tokens_details: { cached_tokens: 5 },
					},
				}
			},
		)
		const platformChatModelSpy = spyOn(models, "chatModel")
		const embedPrivateVectorsSpy = spyOn(models, "embedPrivateVectors")
		const readModelPricesSpy = spyOn(litellmProxy, "readLiteLLMModelPrices")
		for (const chatEntryPoint of ["typed", "spoken", "room", "podcast"]) {
			const chatTurnInput = {
				userId: "reader",
				topicId: customerChat.topicId,
				customerChat,
				isTopicOwner: false,
				isSpoken: chatEntryPoint === "spoken",
				includeAttachments: chatEntryPoint !== "room",
				question: "Explain 5.ts",
				history: [],
				podcastEpisodeChapter:
					chatEntryPoint === "podcast"
						? {
								podcastEpisodeId: "episode",
								podcastEpisodeTitle: "Review",
								chapterPosition: 0,
								chapterTitle: "Chapter",
								turns: [],
								finding: null,
							}
						: undefined,
			}
			const chatReply = await streamChatReply(chatTurnInput)
			if (!chatReply) {
				throw new Error("Missing reply")
			}
			const replyParts = await Array.fromAsync(chatReply.replyParts)
			expect(replyParts[0]?.type).toBe(chatEntryPoint === "podcast" ? "speaker" : "text")
			expect((await chatReply.completion).text).toBe("Done")
			// each call settles against the granted prices
		}
		expect(invokeInspectionChatSpy).toHaveBeenCalledTimes(4)
		for (const [chatInvocation] of invokeInspectionChatSpy.mock.calls) {
			expect(chatInvocation).toMatchObject({
				role: "chat",
				ownerId: "owner",
				version: 4,
				modelId: "approved",
				credential: { provider },
			})
			expect(JSON.stringify(chatInvocation.body)).not.toContain("searchWeb")
		}
		expect(reserveAttemptSpy).toHaveBeenCalledTimes(4)
		expect(settleAttemptSpy).toHaveBeenCalledTimes(4)
		expect(settleAttemptSpy.mock.calls[0]?.[0]).toMatchObject({
			status: "succeeded",
			tokens: { input: 35, cacheRead: 5, output: 12 },
		})
		expect(readModelPricesSpy).not.toHaveBeenCalled()
		expect(platformChatModelSpy).not.toHaveBeenCalled()
		expect(models.embedVector).not.toHaveBeenCalled()
		expect(embedPrivateVectorsSpy).not.toHaveBeenCalled()
	})
}

test("kept summaries and room image descriptions use the same customer route", async () => {
	const customerChat = {
		topicId: "inspection-1",
		ownerId: "owner",
		logicalCallId: "turn",
		inspectionKind: "performance" as const,
		testedSelection: {
			provider: "anthropic" as const,
			credentialVersion: 3,
			providerModelId: "approved",
			rates: SECURITY_CHAT_PRICES,
		},
	}
	const reserveAttemptSpy = spyOn(inspectionChat, "reserveInspectionChatAttempt").mockResolvedValue({
		id: "attempt",
		credential: { provider: "anthropic", apiKey: "fixture" },
	})
	spyOn(inspectionChat, "settleInspectionChatAttempt").mockResolvedValue()
	const platformChatModelSpy = spyOn(models, "chatModel")
	const cheapModelSpy = spyOn(models, "cheapModel")
	spyOn(adapter, "invokeInspectionChat").mockImplementation(async function* () {
		yield {
			id: "response",
			model: "approved",
			choices: [{ index: 0, message: { role: "assistant", content: "Summary" }, finish_reason: "stop" }],
			usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 },
		}
	})
	expect(await generateAttachmentContext("Orders file", customerChat)).toBe("Summary")
	expect(await generateImageContext("data:image/png;base64,cG5n", customerChat)).toBe("Summary")
	expect(reserveAttemptSpy.mock.calls.map((call) => call[1])).toEqual(["attachment", "attachment"])
	expect(cheapModelSpy).not.toHaveBeenCalled()
	expect(platformChatModelSpy).not.toHaveBeenCalled()
})
