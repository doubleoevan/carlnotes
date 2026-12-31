import { mock } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toChatCompletionResponse } from "@carlnotes/models/chatCompletionTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"

// the proxy settings a scoring call needs, the real fetch, and the scoring replies a stubbed proxy returns in order
const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
const originalFetch = globalThis.fetch
const scoringReplies: ScoringReply[] = []
export const scoringRequests: Record<string, unknown>[] = []

// a scoring reply: the structured output a call returns, or a failed proxy response with its status and body
type ScoringReply = object | ProxyFailure
export type ProxyFailure = { proxyStatus: number; proxyBody: string }

// stub the proxy so each scoring call gets the next reply as its structured output or its failed response
export function stubScoringReplies(replies: ScoringReply[]): void {
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	scoringReplies.splice(0, scoringReplies.length, ...replies)
	globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
		scoringRequests.push(JSON.parse(String(init?.body)))
		// one completion whose content is the next reply, repeating the last one past the end
		const scoringReply = scoringReplies[Math.min(scoringRequests.length - 1, scoringReplies.length - 1)]
		if (scoringReply && "proxyStatus" in scoringReply) {
			return new Response(scoringReply.proxyBody, { status: scoringReply.proxyStatus })
		}
		return toChatCompletionResponse(JSON.stringify(scoringReply))
	}) as unknown as typeof fetch
}

// put back the spies, the proxy settings, fetch, the call count, and the connection pool
export function restoreScoringTest(): void {
	mock.restore()
	restoreEnvSettings()
	globalThis.fetch = originalFetch
	scoringRequests.length = 0
	restoreConnectionPool()
}
