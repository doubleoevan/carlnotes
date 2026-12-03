import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { toVisitorPlatformDashboardPageKey } from "@carlnotes/db/visitorPageCaches"
import * as edge from "@carlnotes/server/edgePurge"
import * as monitoring from "@carlnotes/server/monitoring"
import { rebuildPlatformDashboard } from "./dashboardRebuild"
import * as dashboardWorkflows from "./dashboardWorkflowClient"

afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test.each([true, false])(
	"a failed rebuild preserves each window's withdrawal or publication state (withdraw=%p)",
	async (withdraw) => {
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
		const purge = spyOn(edge, "purgeEdgeCacheTagAfterDeletion").mockResolvedValue()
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

		expect(queries.some(({ text }) => text.startsWith("delete"))).toBe(false)
		expect(signal).toHaveBeenCalledTimes(1)
		if (withdraw) {
			expect(update).toBeUndefined()
			expect(keys.every((key) => !cache.has(key))).toBe(true)
			expect(purge.mock.calls).toEqual([windows.map(edge.toPlatformDashboardCacheTag)])
		} else {
			expect(update?.text).not.toContain('"series" =')
			expect(keys.every((key) => cache.has(key))).toBe(true)
			expect(purge).not.toHaveBeenCalled()
		}
	},
)
