import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { ProviderCredential } from "@carlnotes/contracts/inspectionProviders"
import * as inspectionChat from "@carlnotes/db/inspectionChat"
import * as adapter from "@carlnotes/server/inspectionProviderProbe"
import { streamText } from "ai"
import * as models from "./models"
import { customerChatModel } from "./models"
import { classifyUserText } from "./moderation"

const providerRates = {
	inputCostPerToken: 0.000004,
	outputCostPerToken: 0.00002,
	cacheReadInputTokenCost: 0.0000002,
	cacheCreationInputTokenCost: 0.000005,
}
const customerChat: inspectionChat.CustomerChat = {
	ownerId: "owner",
	topicId: "topic",
	logicalCallId: "turn",
	inspectionKind: "performance",
	testedSelection: { provider: "anthropic", providerModelId: "selected", credentialVersion: 2, rates: providerRates },
}
afterEach(() => mock.restore())

function stubAttempts(): {
	reserveAttemptSpy: ReturnType<typeof spyOn<typeof inspectionChat, "reserveInspectionChatAttempt">>
	settleAttemptSpy: ReturnType<typeof spyOn<typeof inspectionChat, "settleInspectionChatAttempt">>
	platformChatModelSpy: ReturnType<typeof spyOn<typeof models, "chatModel">>
} {
	const reserveAttemptSpy = spyOn(inspectionChat, "reserveInspectionChatAttempt").mockImplementation(
		async (chatRoute) => ({
			id: chatRoute.ownerId,
			credential: { provider: "anthropic", apiKey: chatRoute.ownerId } as ProviderCredential,
		}),
	)
	const settleAttemptSpy = spyOn(inspectionChat, "settleInspectionChatAttempt").mockResolvedValue()
	const platformChatModelSpy = spyOn(models, "chatModel")
	return { reserveAttemptSpy, settleAttemptSpy, platformChatModelSpy }
}

async function readReply(): Promise<void> {
	const replyStream = streamText({
		model: customerChatModel(customerChat, "reply"),
		prompt: "Test",
		maxRetries: 0,
		onError: () => {},
	})
	for await (const replyPart of replyStream.stream) {
		if (replyPart.type === "error") {
			throw replyPart.error
		}
	}
}

for (const failureScenario of ["rejected", "unknown", "partial", "measured"]) {
	test(`a provider failure (${failureScenario}) settles once and never calls a platform model`, async () => {
		const { reserveAttemptSpy, settleAttemptSpy, platformChatModelSpy } = stubAttempts()
		// simulate a rejection before any response or a lost stream after a delta
		const invokeInspectionChatSpy = spyOn(adapter, "invokeInspectionChat").mockImplementation(async function* () {
			if (failureScenario === "rejected") {
				throw new adapter.InspectionProviderError(401)
			}
			if (failureScenario !== "unknown") {
				yield { id: "private-id", choices: [{ index: 0, delta: { content: "First" } }] }
			}
			// reported usage must survive a terminal failure
			if (failureScenario === "measured") {
				yield { choices: [], usage: { prompt_tokens: 40, completion_tokens: 10 } }
			}
			throw new Error("private provider message")
		})
		// neither SDK nor proxy retries the request
		await expect(readReply()).rejects.toThrow(/^(Failed to process successful response|Inspection chat unavailable)$/)
		expect(invokeInspectionChatSpy).toHaveBeenCalledTimes(1)
		expect(platformChatModelSpy).not.toHaveBeenCalled()
		expect(reserveAttemptSpy).toHaveBeenCalledTimes(1)
		expect(settleAttemptSpy).toHaveBeenCalledTimes(1)
		const attemptSettlement = settleAttemptSpy.mock.calls[0]?.[0]
		// only a confirmed refusal can release unmeasured usage
		expect(attemptSettlement?.status).toBe("failed")
		expect(JSON.stringify(attemptSettlement)).not.toContain("private")

		if (failureScenario === "measured") {
			expect(attemptSettlement?.costDollars).toBeCloseTo(0.00036, 8)
		} else {
			expect(attemptSettlement?.costDollars).toBe(failureScenario === "rejected" ? 0 : null)
		}
	})
}

test("every customer room post uses the same classification prompt on its owner's key", async () => {
	const { reserveAttemptSpy, settleAttemptSpy } = stubAttempts()
	const cheapModelSpy = spyOn(models, "cheapModel")
	const invokeInspectionChatSpy = spyOn(adapter, "invokeInspectionChat").mockImplementation(
		async function* (chatInvocation) {
			yield {
				id: chatInvocation.ownerId,
				model: "selected",
				choices: [
					{
						index: 0,
						message: { role: "assistant", content: JSON.stringify({ isViolation: false, category: null }) },
						finish_reason: "stop",
					},
				],
				usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 },
			}
		},
	)
	const moderationResults = await Promise.all(
		["owner", "another", "owner"].map((ownerId) =>
			classifyUserText({
				customerChat: { ...customerChat, ownerId },
				text: "Hello team",
				textKind: "a chat room message",
			}),
		),
	)
	expect(moderationResults.map((moderationResult) => moderationResult.outcome)).toEqual([
		"classified",
		"classified",
		"classified",
	])
	expect(cheapModelSpy).not.toHaveBeenCalled()
	expect(reserveAttemptSpy.mock.calls.map((call) => call[1])).toEqual([
		"textModeration",
		"textModeration",
		"textModeration",
	])
	// the operator's shared cache and model are bypassed
	expect(settleAttemptSpy).toHaveBeenCalledTimes(3)
	for (const [chatInvocation] of invokeInspectionChatSpy.mock.calls) {
		expect(chatInvocation.credential).toEqual({ provider: "anthropic", apiKey: chatInvocation.ownerId })
		expect(JSON.stringify(chatInvocation.body.messages)).toContain("Hello team")
	}
})

test("the first text reaches the reader while the provider is still writing", async () => {
	// the provider waits for the reader before sending its usage
	const { settleAttemptSpy } = stubAttempts()
	const resumeProvider = Promise.withResolvers<void>()
	spyOn(adapter, "invokeInspectionChat").mockImplementation(async function* () {
		yield { id: "reply", choices: [{ index: 0, delta: { content: "First" }, finish_reason: null }] }
		await resumeProvider.promise
		yield {
			id: "reply",
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
			usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
		}
	})
	const replyStream = streamText({
		model: customerChatModel(customerChat, "reply"),
		prompt: "test",
		maxRetries: 0,
		onError: () => {},
	})
	for await (const replyPart of replyStream.stream) {
		if (replyPart.type === "text-delta") {
			expect(replyPart.text).toBe("First")
			expect(settleAttemptSpy).not.toHaveBeenCalled()
			// the hold survives until the provider reports usage
			resumeProvider.resolve()
		}
	}
	expect(settleAttemptSpy).toHaveBeenCalledTimes(1)
})
