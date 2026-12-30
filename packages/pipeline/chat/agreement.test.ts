// agreement check tests: a message with no words makes no call, the call sees only the user's words and the proposal,
// its decision comes back through the schema, and a failed call agrees to nothing
import { afterEach, expect, mock, test } from "bun:test"
import { toChatCompletionResponse } from "@carlnotes/models/chatCompletionTestFixtures"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { checkAgreement } from "./agreement"

// the proxy settings a model call needs, the real fetch, and the request bodies a stubbed fetch saw
const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
const originalFetch = globalThis.fetch
const sentRequestBodies: { messages: { role: string; content: string }[] }[] = []

// stub the proxy with a chat completion whose content is the given text, recording each request body
function stubProxyReply(content: string): void {
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	globalThis.fetch = (async (_url: string, init: RequestInit) => {
		sentRequestBodies.push(JSON.parse(String(init.body)))
		return toChatCompletionResponse(content)
	}) as unknown as typeof fetch
}

// put back the proxy settings, fetch, and the spies, and forget the recorded requests
afterEach(() => {
	restoreEnvSettings()
	mock.restore()
	globalThis.fetch = originalFetch
	sentRequestBodies.length = 0
})

// a message with no words is unclear, and no model call is made
test("a message with no words is unclear with no call", async () => {
	stubProxyReply('{"decision":"agree"}')
	expect(await checkAgreement({ userWords: "   ", proposal: "frequency: daily" })).toEqual({
		decision: "unclear",
		totalTokens: 0,
	})
	expect(sentRequestBodies).toHaveLength(0)
})

// the call sends one message holding only the user's words and the proposal, and returns the decision and its tokens
test("the check sees only the user's words and the proposal and returns the decision", async () => {
	// a proxy that reads the reply as agreement
	stubProxyReply('{"decision":"agree"}')
	const checkAgreementResult = await checkAgreement({ userWords: "sounds good, do it", proposal: "frequency: daily" })
	expect(checkAgreementResult).toEqual({ decision: "agree", totalTokens: 126 })

	// one user message, with the words and the proposal fenced as untrusted data
	const [requestBody] = sentRequestBodies
	expect(requestBody?.messages).toHaveLength(1)
	expect(requestBody?.messages[0]?.content).toContain("sounds good, do it")
	expect(requestBody?.messages[0]?.content).toContain("frequency: daily")
	const fencedValues = toUntrustedFences(String(requestBody?.messages[0]?.content)).map(
		(untrustedFence) => untrustedFence.value,
	)
	expect(fencedValues).toContain("sounds good, do it")
})

test("deny a cancelled turn before dispatch and retain the receipt if it stops during agreement", async () => {
	// Stop the first turn before it can send the approval message.
	stubProxyReply('{"decision":"agree"}')
	const pendingTopicEdit = { userWords: "yes", proposal: "frequency: daily" }
	expect(await checkAgreement({ ...pendingTopicEdit, chatTurnSignal: AbortSignal.abort() })).toEqual({
		decision: "unclear",
		totalTokens: 0,
	})
	expect(sentRequestBodies).toHaveLength(0)

	// Simulate a disconnect immediately after the next request reaches the model.
	const chatTurnController = new AbortController()
	const proxyFetch = globalThis.fetch
	globalThis.fetch = (async (proxyUrl: string, proxyRequestOptions: RequestInit) => {
		chatTurnController.abort()
		proxyRequestOptions.signal?.throwIfAborted()
		return proxyFetch(proxyUrl, proxyRequestOptions)
	}) as unknown as typeof fetch
	// Keep the reported spend without granting permission for an edit.
	const interruptedAgreementCheck = await checkAgreement({
		...pendingTopicEdit,
		chatTurnSignal: chatTurnController.signal,
	})
	expect(interruptedAgreementCheck).toEqual({ decision: "unclear", totalTokens: 126 })
	expect(sentRequestBodies).toHaveLength(1)
})

// a call that fails agrees to nothing
test("a failed check is unclear", async () => {
	// a proxy that cannot be reached, and a quiet error report
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	globalThis.fetch = (async () => {
		throw new TypeError("fetch failed")
	}) as unknown as typeof fetch
	quietErrorReports()

	// the check is unclear and spent nothing it can count
	expect(await checkAgreement({ userWords: "yes", proposal: "frequency: daily" })).toEqual({
		decision: "unclear",
		totalTokens: 0,
	})
})
