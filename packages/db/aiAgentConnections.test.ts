import { afterEach, expect, test } from "bun:test"
import { loadConnectedAiAgents, revokeConnectedAiAgent } from "./aiAgentConnections"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"

afterEach(restoreConnectionPool)

test("disconnect locks the owner and revokes the whole app group", async () => {
	// Include both registered hosts and another app.
	const queries = stubConnectionPool(({ text }) =>
		text.includes('from "oauth_clients"')
			? [
					["current", null, ["https://chatgpt.com/"]],
					["legacy", null, ["https://chat.openai.com/"]],
					["separate", null, ["https://claude.ai/"]],
				]
			: [],
	)
	await revokeConnectedAiAgent({ userId: "owner", aiAgentId: "domain:chatgpt.com" })

	// Include rotated tokens but exclude revoked grants from the lookup.
	expect(queries[0]?.text).toContain("for update")
	expect(queries[1]?.text).toContain(" union ")
	expect(queries[1]?.text).toContain('"revoked" is null')
	expect(queries[1]?.text).not.toContain("rotated_at")
	expect(queries[1]?.values).toEqual(["owner", "owner"])
	expect(queries[2]?.values.slice(1)).toEqual(["owner", "current", "legacy"])
	expect(queries[3]?.values).toEqual(["owner", "current", "legacy"])
})

test("an absent grant leaves tokens and consents untouched", async () => {
	// Stop after locking the owner and reading their grants.
	const queries = stubConnectionPool()
	await revokeConnectedAiAgent({ userId: "owner", aiAgentId: "domain:chatgpt.com" })
	expect(queries).toHaveLength(2)
})

test("merge distinct Source registrations with the live grant and keep local clients", async () => {
	// Keep the same app label across two client IDs.
	const queries = stubConnectionPool(({ text }) =>
		text.includes('from "sources"')
			? [
					["old", "chat.openai.com"],
					["local", null],
				]
			: [["current", null, ["https://chatgpt.com/callback"], "2026-11-21 00:00:00"]],
	)
	const agents = await loadConnectedAiAgents("owner")
	expect(agents).toMatchObject([
		{ label: "ChatGPT", clientIds: ["current", "old"], isConnected: true },
		{ label: "Local client", clientIds: ["local"], isConnected: false },
	])
	expect(queries).toHaveLength(2)
	// Exclude malformed domain fields without excluding explicit nulls.
	const history = queries[1]?.text
	expect(history).toContain("select distinct")
	expect(history).toContain("jsonb_typeof")
	expect(history).not.toContain("limit")
})

test("propagate a failed Source read", async () => {
	// Fail only the history query after loading the live grants.
	stubConnectionPool(({ text }) => {
		if (text.includes('from "sources"')) {
			throw Error("read failed")
		}
		return []
	})
	await expect(loadConnectedAiAgents("owner")).rejects.toThrow()
})
