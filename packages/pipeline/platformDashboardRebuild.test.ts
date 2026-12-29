import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { DAY_MS, toLastCompletedUtcDay } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "@carlnotes/db/redisClientStub"
import { toVisitorPlatformDashboardPageKey } from "@carlnotes/db/visitorPageCaches"
import * as edge from "@carlnotes/server/edgePurge"
import * as monitoring from "@carlnotes/server/monitoring"
import { takeDashboardAiSummaryAllowance, takePlatformAiSummaryAllowance } from "./dashboardAiSummary"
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

test("the public build gets the first calls even if a subject rebuild races the nightly sweep", async () => {
	// keep every subject out until Temporal confirms the public windows have finished
	stubRedisClient()
	stubConnectionPool(() => [["claimed"]])
	const lastDay = toLastCompletedUtcDay()
	spyOn(Date, "now").mockReturnValue(Date.parse(lastDay) + DAY_MS)
	const dashboardSubject = { dashboardKind: "topicDashboard", subjectId: "waiting" } as const
	const startWorkflow = spyOn(temporal, "startWorkflowOnce").mockResolvedValue()
	// defer the subject workflow during the first sweep
	const readPlatformStatus = spyOn(temporal, "readWorkflowStatus")
		.mockResolvedValueOnce("RUNNING")
		.mockResolvedValue("COMPLETED")
	await dashboardWorkflows.startDashboardSnapshotsWorkflow(lastDay)
	expect(startWorkflow.mock.calls.map(([args]) => args.workflow)).toEqual(["buildPlatformDashboardWorkflow"])
	expect(readPlatformStatus).toHaveBeenCalledWith(startWorkflow.mock.calls[0]?.[0].workflowId)
	// reserve public notes while the scheduled workflow is running
	expect(await takeDashboardAiSummaryAllowance(dashboardSubject)).toBe("sharedBudgetUnavailable")
	expect(await takePlatformAiSummaryAllowance()).toBeFunction()
	await dashboardWorkflows.startDashboardSnapshotsWorkflow(lastDay)
	expect(startWorkflow.mock.calls.at(-1)?.[0].workflow).toBe("buildDashboardSnapshotsWorkflow")
	expect(await takeDashboardAiSummaryAllowance(dashboardSubject)).toBeFunction()
})

test("a stalled platform build cannot block snapshots or grant early subject spending", async () => {
	// let the daily grace period expire before the sweep
	stubRedisClient()
	const startWorkflow = spyOn(temporal, "startWorkflowOnce").mockResolvedValue()
	spyOn(temporal, "readWorkflowStatus").mockResolvedValue("RUNNING")
	await dashboardWorkflows.startDashboardSnapshotsWorkflow("2024-08-07")
	expect(startWorkflow.mock.calls.at(-1)?.[0].workflow).toBe("buildDashboardSnapshotsWorkflow")
	expect(await takeDashboardAiSummaryAllowance({ dashboardKind: "teamDashboard", subjectId: "blocked" })).toBe(
		"sharedBudgetUnavailable",
	)
})

test("retry opening the budget before consuming the day's only scheduled subject build", async () => {
	// keep a transient interruption from skipping all the nightly summaries
	const lastDay = toLastCompletedUtcDay()
	spyOn(Date, "now").mockReturnValue(Date.parse(lastDay) + DAY_MS)
	const startWorkflow = spyOn(temporal, "startWorkflowOnce").mockResolvedValue()
	spyOn(temporal, "readWorkflowStatus").mockResolvedValue("COMPLETED")
	stubUnreachableRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	await dashboardWorkflows.startDashboardSnapshotsWorkflow(lastDay)
	expect(startWorkflow).toHaveBeenCalledTimes(1)
	// recover the store on the next sweep
	restoreRedisClient()
	stubRedisClient()
	stubConnectionPool(() => [["claimed"]])
	await dashboardWorkflows.startDashboardSnapshotsWorkflow(lastDay)
	expect(startWorkflow.mock.calls.at(-1)?.[0].workflow).toBe("buildDashboardSnapshotsWorkflow")
})
