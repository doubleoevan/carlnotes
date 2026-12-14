import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { toVisitorPlatformDashboardPageKey } from "@carlnotes/db/visitorPageCaches"
import * as edge from "@carlnotes/server/edgePurge"
import * as monitoring from "@carlnotes/server/monitoring"
import { rebuildPlatformDashboard } from "./dashboardRebuild"
import * as dashboardWorkflows from "./dashboardWorkflowClient"
import * as writer from "./platformDashboardAiSummary"
import * as temporal from "./temporalClient"

afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test.each([true, false])(
	"a failed rebuild preserves each window's withdrawal or publication state (withdraw=%p)",
	async (withdraw) => {
		// both windows' public copies cached, both rows locked and updated, and a worker that cannot be reached
		const windows = ["day", "week"] as const
		const keys = windows.map(toVisitorPlatformDashboardPageKey)
		const cache = stubRedisClient(new Map(keys.map((key) => [key, "public copy"])))
		const queries = stubConnectionPool(({ text }) =>
			text.endsWith("for update")
				? windows.map((window) => [window, 1, null, null, null])
				: text.startsWith("update")
					? windows.map((window) => [window])
					: [],
		)
		const purgeSpy = spyOn(edge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
		const signal = spyOn(dashboardWorkflows, "startPlatformDashboardWorkflow").mockRejectedValue(
			new Error("worker offline"),
		)
		spyOn(monitoring, "reportError").mockImplementation(() => {})
		await rebuildPlatformDashboard(withdraw)

		// Both durable rows advance under the same lock even when the worker cannot be reached.
		expect(queries.some(({ text }) => text.includes("order by") && text.endsWith("for update"))).toBe(true)
		const update = queries.find(({ text }) => text.startsWith("update"))
		if (!withdraw) {
			expect(update?.text).toContain('"generation"+1')
		}

		// nothing is deleted, and the rebuild is asked for once
		expect(queries.some(({ text }) => text.startsWith("delete"))).toBe(false)
		expect(signal).toHaveBeenCalledTimes(1)

		// a withdrawal clears both windows at the origin and the edge
		if (withdraw) {
			expect(update).toBeUndefined()
			expect(keys.every((key) => !cache.has(key))).toBe(true)
			expect(purgeSpy.mock.calls).toEqual([windows.map(edge.toPlatformDashboardCacheTag)])
		} else {
			// a publication leaves the series, the cached copies, and the edge alone
			expect(update?.text).not.toContain('"series" =')
			expect(keys.every((key) => cache.has(key))).toBe(true)
			expect(purgeSpy).not.toHaveBeenCalled()
		}
	},
)

test("the sweep starts a distinct platform build when the prompt changes on the same day", async () => {
	// let Temporal deduplicate repeated sweeps with the same wording
	const start = spyOn(temporal, "startWorkflowOnce").mockResolvedValue()
	const prompt = await writer.loadPlatformDashboardPrompt()
	const load = spyOn(writer, "loadPlatformDashboardPrompt").mockResolvedValue(prompt)
	await dashboardWorkflows.startPlatformDashboardWorkflow("2026-12-03", true)
	await dashboardWorkflows.startPlatformDashboardWorkflow("2026-12-03", true)
	expect(start.mock.calls[0]?.[0].workflowId).toBe(start.mock.calls[1]?.[0].workflowId)

	// pin the wording used to schedule both editions to this build
	const changed = { ...prompt, hash: "changed", template: "New wording" }
	load.mockResolvedValue(changed)
	await dashboardWorkflows.startPlatformDashboardWorkflow("2026-12-03", true)
	expect(start.mock.calls[2]?.[0].workflowId).not.toBe(start.mock.calls[0]?.[0].workflowId)
	expect(start.mock.calls[2]?.[0].args).toEqual([{ lastDay: "2026-12-03", nightly: true, prompt: changed }])
})
