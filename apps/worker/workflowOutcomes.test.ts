import { expect, spyOn, test } from "bun:test"
import * as redis from "@carlnotes/db/redis"
import * as slots from "@carlnotes/db/redisRateLimits"
import * as temporal from "@carlnotes/pipeline/temporalClient"
import * as analytics from "@carlnotes/server/analytics"
import * as monitoring from "@carlnotes/server/monitoring"
import * as tracing from "@carlnotes/server/monitoringTracing"
import {
	finishWorkflow,
	recoverWorkflowOutcomes,
	withWorkflowTelemetryDeadline,
	workflowOutcome,
} from "./workflowOutcomes"

test("failure, skipped work and continued runs never report successful publication", () => {
	expect(workflowOutcome("recordPodcastEpisodeWorkflow", "failed")).toBe("episode_recording_failed")
	expect(workflowOutcome("recordPodcastEpisodeWorkflow", "skipped")).toBeUndefined()
	expect(workflowOutcome("recordPodcastEpisodeWorkflow", "succeeded")).toBe("episode_recorded")
	expect(workflowOutcome("closeAccountWorkflow", "succeeded")).toBeUndefined()
	expect(workflowOutcome("distillPersonalSourcesContext", "failed")).toBe(
		workflowOutcome("summarizePersonalSourcesContext", "failed"),
	)
})

test("live workflow sends one bounded timeline after retry without inputs or activity results", async () => {
	const { createWorkflowTestEnvironment, runTestWorkflow } = await import("./workflows/workflowTestFixtures")
	const testEnvironment = await createWorkflowTestEnvironment()
	const capturedTimelines: unknown[] = []
	const taskQueue = "coverage-test"
	let screeningAttemptCount = 0
	try {
		const workflowResult = await runTestWorkflow({
			testEnvironment,
			taskQueue,
			workflowName: "screenSourceWorkflow",
			workflowArgs: ["secret"],
			workers: [
				{
					taskQueue,
					workflowsPath: new URL("./workflows/screenSource.ts", import.meta.url).pathname,
					interceptors: { workflowModules: [new URL("./workflows/workflowTelemetry.ts", import.meta.url).pathname] },
					sinks: {
						telemetry: {
							finish: {
								callDuringReplay: false,
								fn(_, workflowTimeline: unknown) {
									capturedTimelines.push(workflowTimeline)
								},
							},
						},
					},
					activities: {
						screenSource: async () => {
							// count retries as one scheduled stage and trace each attempt separately
							screeningAttemptCount++
							if (screeningAttemptCount === 1) {
								throw Error("secret")
							}
							return "ready"
						},
					},
				},
			],
		})

		// verify one successful timeline after two attempts
		expect(workflowResult).toBeUndefined()
		expect(screeningAttemptCount).toBe(2)
		expect(capturedTimelines).toHaveLength(1)
		expect(capturedTimelines[0]).toMatchObject({
			outcome: "succeeded",
			stages: [{ name: "screenSource", count: 1, failed: 0 }],
		})
		expect(JSON.stringify(capturedTimelines)).not.toContain("secret")
	} finally {
		// stop the test server after the workflow finishes
		await testEnvironment.teardown()
	}
}, 120000)

test("a continued backfill starts its next timeline at the new run", async () => {
	// run two consecutive pages on a local Temporal worker
	const { createWorkflowTestEnvironment, runTestWorkflow } = await import("./workflows/workflowTestFixtures")
	const testEnvironment = await createWorkflowTestEnvironment()
	const capturedTimelines: { start: number; end: number; outcome: string }[] = []
	const taskQueue = "coverage-continuation"
	let backfillPageIndex = 0
	try {
		await runTestWorkflow({
			testEnvironment,
			taskQueue,
			workflowName: "backfillTopicImagesWorkflow",
			workflowArgs: [{ mode: "resize" }],
			workers: [
				{
					taskQueue,
					workflowsPath: new URL("./workflows/backfillTopicImages.ts", import.meta.url).pathname,
					interceptors: { workflowModules: [new URL("./workflows/workflowTelemetry.ts", import.meta.url).pathname] },
					sinks: {
						telemetry: {
							finish: {
								callDuringReplay: false,
								fn(_, workflowTimeline: (typeof capturedTimelines)[number]) {
									capturedTimelines.push(workflowTimeline)
								},
							},
						},
					},
					activities: {
						async listBackfillTopicIds() {
							// separate the two start times before returning the continuation cursor
							await Bun.sleep(20)
							return { topicIds: [], nextCursor: backfillPageIndex++ === 0 ? { id: "next" } : undefined }
						},
					},
				},
			],
		})

		// exclude the first page from the next page's elapsed time
		expect(capturedTimelines.map((capturedTimeline) => capturedTimeline.outcome)).toEqual(["continued", "succeeded"])
		expect(capturedTimelines[1]?.start ?? 0).toBeGreaterThanOrEqual(capturedTimelines[0]?.end ?? Infinity)
		expect(capturedTimelines[1]?.start ?? 0).toBeGreaterThan(capturedTimelines[0]?.start ?? Infinity)
	} finally {
		await testEnvironment.teardown()
	}
}, 120000)

test("a slow stage write can finish after the sink releases its Workflow Task", async () => {
	// leave a real promise pending beyond the sink deadline
	const pendingStageWrite = Promise.withResolvers<number>()
	expect(await withWorkflowTelemetryDeadline(pendingStageWrite.promise)).toBeNull()

	// verify a late completion and an immediate result
	pendingStageWrite.resolve(1)
	expect(await pendingStageWrite.promise).toBe(1)
	expect(await withWorkflowTelemetryDeadline(Promise.resolve(2))).toBe(2)
}, 2000)

test("each workflow emits its own terminal status on a live run and suppresses duplicates and continuation", async () => {
	// isolate the sink from the SDK, database and Temporal cluster
	const monitoringStartedSpy = spyOn(monitoring, "isMonitoringStarted").mockReturnValue(true)
	const claimSlotSpy = spyOn(slots, "takeRateLimitSlot").mockResolvedValue(0)
	const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
	const traceWorkflowTimelineSpy = spyOn(tracing, "traceWorkflowTimeline").mockImplementation(() => {})
	const recordOperationSpy = spyOn(monitoring, "recordOperation").mockImplementation(() => {})
	try {
		// read the workflow names from the coverage guide
		const telemetryGuide = await Bun.file(new URL("../docs/telemetry-coverage.md", import.meta.url)).text()
		const workflowRows = telemetryGuide
			.split("\n")
			.filter((guideLine) => guideLine.startsWith("| Temporal "))
			.flatMap((guideLine) => {
				// separate the workflow names from the events after workflow_finished
				const [, workflowNames, workflowEvents] = guideLine.split("|")
				const domainEvents = Array.from(
					(workflowEvents ?? "").matchAll(/\+`(\w+)`/g),
					(eventMatch) => eventMatch[1] ?? "",
				).slice(1)
				return Array.from((workflowNames ?? "").matchAll(/`(\w+)`/g), (workflowMatch) => ({
					workflow: workflowMatch[1] ?? "",
					domain: domainEvents,
				}))
			})
		expect(workflowRows).toHaveLength(30)
		expect(workflowRows.map(({ workflow }) => workflow)).toContain("refreshTopicPostLinkWorkflow")

		// exercise every workflow with all six outcomes
		for (const { workflow: workflowType, domain: domainEvents } of workflowRows) {
			for (const workflowOutcomeName of [
				"succeeded",
				"failed",
				"stopped",
				"skipped",
				"partial",
				"continued",
			] as const) {
				trackBotEventSpy.mockClear()
				const workflowTimeline = {
					hasPublishedEpisode:
						workflowOutcomeName === "succeeded" &&
						domainEvents.some((eventName) => eventName.endsWith("episode_recorded")),
					start: 100,
					end: 123,
					outcome: workflowOutcomeName,
					stages: [{ name: "work", count: 1, start: 100, end: 122, failed: 0 }],
				}
				await finishWorkflow("sensitive", workflowType, workflowTimeline)
				expect(traceWorkflowTimelineSpy).toHaveBeenLastCalledWith("sensitive", workflowType, workflowTimeline)
				expect(recordOperationSpy).toHaveBeenLastCalledWith(workflowType, workflowOutcomeName, 23)
				expect(trackBotEventSpy.mock.calls.filter(([botEvent]) => botEvent === "workflow_finished")).toHaveLength(
					workflowOutcomeName === "continued" ? 0 : 1,
				)
				// check the exact event owned by the sink against the published inventory
				const productEvents =
					workflowType === "runInspectionWorkflow"
						? []
						: domainEvents.filter((eventName) => eventName !== "topic_memories_extracted")
				const expectedEvents = productEvents.filter((eventName) => {
					if (workflowOutcomeName === "continued") {
						return false
					}
					// count neutral completions for every terminal status
					if (eventName.endsWith("_finished")) {
						return true
					}
					return eventName.endsWith("_failed") ? workflowOutcomeName === "failed" : workflowOutcomeName === "succeeded"
				})
				// compare the delivered product events in order
				expect<string[]>(
					trackBotEventSpy.mock.calls
						.map(([eventName]) => eventName)
						.filter((eventName) => eventName !== "workflow_finished"),
					workflowType,
				).toEqual(expectedEvents)
				expect(JSON.stringify(trackBotEventSpy.mock.calls)).not.toContain("sensitive")

				// prevent competing claims from duplicating workflow or domain events
				trackBotEventSpy.mockClear()
				claimSlotSpy.mockResolvedValueOnce(120)
				await finishWorkflow("sensitive", workflowType, workflowTimeline)
				expect(trackBotEventSpy).not.toHaveBeenCalled()
			}
		}

		// keep the publication when optional inspection artwork fails
		await finishWorkflow("episode", "recordInspectionPodcastEpisodeWorkflow", {
			start: 0,
			end: 10,
			outcome: "partial",
			hasPublishedEpisode: true,
			stages: [{ name: "publishInspectionPodcastEpisode", count: 1, failed: 0, start: 2, end: 5 }],
		})
		expect(trackBotEventSpy.mock.calls.map(([botEvent]) => botEvent)).toEqual([
			"workflow_finished",
			"inspection_episode_recorded",
		])
		trackBotEventSpy.mockClear()

		// withhold recorded events for legacy or removed episodes, even after an image failure
		for (const workflowOutcomeName of ["succeeded", "partial"] as const) {
			await finishWorkflow("old", "recordPodcastEpisodeWorkflow", {
				start: 0,
				end: 7,
				outcome: workflowOutcomeName,
				stages: [{ name: "publishPodcastEpisode", count: 1, failed: 0, start: 1, end: 2 }],
			})
			expect(trackBotEventSpy.mock.calls.map(([botEvent]) => botEvent)).toEqual(["workflow_finished"])
			trackBotEventSpy.mockClear()
		}

		// retain the live outcome when the claim store is unavailable
		claimSlotSpy.mockRejectedValueOnce(Error("Redis offline"))
		await finishWorkflow("other", "runInspectionWorkflow", { start: 0, end: 7, outcome: "stopped", stages: [] })
		expect(trackBotEventSpy).toHaveBeenCalledTimes(1)

		// let the live sink return while a competing recovery claim is pending
		const pendingClaim = Promise.withResolvers<number>()
		claimSlotSpy.mockReturnValueOnce(pendingClaim.promise)
		const workflowTimeline = { start: 0, end: 7, outcome: "stopped" as const, stages: [], parentRunId: "parent" }
		const outcomeDelivery = finishWorkflow("slow", "runInspectionWorkflow", workflowTimeline)
		await withWorkflowTelemetryDeadline(outcomeDelivery)
		expect(trackBotEventSpy).toHaveBeenCalledTimes(1)

		// suppress both the trace and event after a late denial
		pendingClaim.resolve(120)
		await outcomeDelivery
		expect(traceWorkflowTimelineSpy).not.toHaveBeenCalledWith("slow", "runInspectionWorkflow", workflowTimeline)
		expect(trackBotEventSpy).toHaveBeenCalledTimes(1)

		// accept a recovery claim that arrives after the live sink's deadline
		claimSlotSpy.mockImplementationOnce(async () => {
			await Bun.sleep(650)
			return 0
		})
		await finishWorkflow("recovered", "runInspectionWorkflow", workflowTimeline, "recovery")
		expect(trackBotEventSpy).toHaveBeenCalledTimes(2)

		// suppress a second sweep of the same claimed run
		claimSlotSpy.mockResolvedValueOnce(120)
		await finishWorkflow("recovered", "runInspectionWorkflow", workflowTimeline, "recovery")
		expect(trackBotEventSpy).toHaveBeenCalledTimes(2)
	} finally {
		// restore the monitoring and delivery hooks
		monitoringStartedSpy.mockRestore()
		claimSlotSpy.mockRestore()
		trackBotEventSpy.mockRestore()
		traceWorkflowTimelineSpy.mockRestore()
		recordOperationSpy.mockRestore()
	}
})

test("recovery observes a hard termination, resumes visibility pages and races a live sink", async () => {
	// read real close metadata from the local Temporal server without advanced filters
	const { createWorkflowTestEnvironment, runWithTestWorkers } = await import("./workflows/workflowTestFixtures")
	const workflowTestEnvironment = await createWorkflowTestEnvironment()
	try {
		const { client: temporalClient } = workflowTestEnvironment
		const workflowHandle = await temporalClient.workflow.start("screenSourceWorkflow", {
			workflowId: crypto.randomUUID(),
			taskQueue: "offline-recovery",
			args: ["private"],
		})

		// terminate the local run while its first activity is still executing
		await runWithTestWorkers(
			workflowTestEnvironment,
			[
				{
					taskQueue: "offline-recovery",
					workflowsPath: new URL("./workflows/screenSource.ts", import.meta.url).pathname,
					activities: { screenSource: () => workflowHandle.terminate("private") },
				},
			],
			async () => {
				await workflowHandle.result().catch(() => undefined)
			},
		)
		const closedWorkflow = await workflowHandle.describe()
		expect(closedWorkflow.status.name).toBe("TERMINATED")
		const closedExecution = closedWorkflow.raw.workflowExecutionInfo
		if (!closedExecution) {
			throw Error("Missing execution")
		}

		// use the local Temporal client for recovery
		const monitoringStartedSpy = spyOn(monitoring, "isMonitoringStarted").mockReturnValue(true)
		const getClientSpy = spyOn(temporal, "getClient").mockResolvedValue(temporalClient)

		// grant one claim per run across concurrent callers
		const claimedKeys = new Set<string>()
		const readSlots = spyOn(slots, "loadTakenRateLimitSlots").mockImplementation(
			async (keys) => new Set(keys.filter((key) => claimedKeys.has(key))),
		)
		const claimSlotSpy = spyOn(slots, "takeRateLimitSlot").mockImplementation(async ({ key: slotKey }) => {
			if (claimedKeys.has(slotKey)) {
				return 1
			}
			claimedKeys.add(slotKey)
			return 0
		})

		// capture recovered events and traces locally
		const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
		const traceWorkflowTimelineSpy = spyOn(tracing, "traceWorkflowTimeline").mockImplementation(() => {})
		const recordOperationSpy = spyOn(monitoring, "recordOperation").mockImplementation(() => {})

		// persist the visibility cursor between sweeps in memory
		let recoveryCursor: unknown = null
		const readCursorSpy = spyOn(redis, "readRedisJson").mockImplementation(
			async <Value>() => recoveryCursor as Value | null,
		)
		const saveCursorSpy = spyOn(redis, "saveRedisJson").mockImplementation(async ({ value: cursorValue }) => {
			recoveryCursor = cursorValue
		})

		// control the visibility pages returned by the test service
		const workflowService = temporalClient.workflowService
		const listExecutionsSpy = spyOn(workflowService, "listWorkflowExecutions")
		type VisibilityPage = Awaited<ReturnType<typeof workflowService.listWorkflowExecutions>>
		const visibilityPage = (
			workflowExecutions: VisibilityPage["executions"],
			nextPageToken: Uint8Array = new Uint8Array(),
		): VisibilityPage => ({
			executions: workflowExecutions,
			nextPageToken,
			toJSON: () => ({}),
		})
		try {
			// recover a late run in the overlapping window without forwarding its arguments
			listExecutionsSpy.mockResolvedValueOnce(visibilityPage([]))
			await recoverWorkflowOutcomes()
			expect(trackBotEventSpy).not.toHaveBeenCalled()

			// keep the cursor unchanged when a Redis outage prevents the claim
			const previousCursor = recoveryCursor
			listExecutionsSpy.mockResolvedValueOnce(visibilityPage([closedExecution]))
			claimSlotSpy.mockResolvedValueOnce(null)
			await expect(recoverWorkflowOutcomes()).rejects.toThrow("claim unavailable")
			expect(recoveryCursor).toEqual(previousCursor)
			expect(trackBotEventSpy).not.toHaveBeenCalled()
			listExecutionsSpy.mockClear()

			// Count only new claims after the failed attempt.
			claimSlotSpy.mockClear()
			readSlots.mockClear()
			// check the page limit and save the continuation token
			listExecutionsSpy.mockResolvedValue(visibilityPage([closedExecution], new Uint8Array([11])))
			await recoverWorkflowOutcomes()
			expect(listExecutionsSpy).toHaveBeenCalledTimes(4)
			expect(readSlots).toHaveBeenCalledTimes(4)
			expect(claimSlotSpy).toHaveBeenCalledTimes(1)
			expect(recoveryCursor).toMatchObject({ token: "Cw==" })

			// check the single recovered outcome and original timestamps
			expect(trackBotEventSpy.mock.calls.filter(([botEvent]) => botEvent === "workflow_finished")).toHaveLength(1)
			expect(traceWorkflowTimelineSpy.mock.calls[0]?.[2]).toMatchObject({
				outcome: "failed",
				start: closedWorkflow.startTime.getTime(),
				end: closedWorkflow.closeTime?.getTime(),
				stages: [{ name: "recoveredActivity", count: 1, failed: 1, end: closedWorkflow.closeTime?.getTime() }],
			})
			expect(JSON.stringify([trackBotEventSpy.mock.calls, traceWorkflowTimelineSpy.mock.calls])).not.toContain(
				"private",
			)
			listExecutionsSpy.mockRejectedValueOnce(Error("expired page"))
			await expect(recoverWorkflowOutcomes()).rejects.toThrow("expired page")
			expect(typeof recoveryCursor).toBe("number")
			expect(listExecutionsSpy.mock.calls[4]?.[0]?.query).toBe(listExecutionsSpy.mock.calls[0]?.[0]?.query)

			// race live reporting against recovery for the same run
			listExecutionsSpy.mockResolvedValue(visibilityPage([closedExecution]))
			claimedKeys.clear()
			trackBotEventSpy.mockClear()
			await Promise.all([
				recoverWorkflowOutcomes(),
				finishWorkflow(closedWorkflow.runId, closedWorkflow.type, { start: 0, end: 9, outcome: "failed", stages: [] }),
			])
			expect(trackBotEventSpy.mock.calls.filter(([botEvent]) => botEvent === "workflow_finished")).toHaveLength(1)

			// exercise canceled, timed-out and unknown rows under a stale watermark
			recoveryCursor = Date.now() - 48 * 3600000
			listExecutionsSpy.mockResolvedValueOnce(
				visibilityPage([
					{ ...closedExecution, status: 4, execution: { runId: "canceled" } },
					{ ...closedExecution, status: 7, execution: { runId: "timeout" } },
					{ ...closedExecution, type: { name: "unknown" } },
				]),
			)

			// check the recovered cancellation and timeout separately
			await recoverWorkflowOutcomes()
			expect(traceWorkflowTimelineSpy.mock.calls.slice(-2).map((traceArguments) => traceArguments[2].outcome)).toEqual([
				"stopped",
				"failed",
			])
		} finally {
			// restore the real services before stopping Temporal
			for (const workflowSpy of [
				monitoringStartedSpy,
				getClientSpy,
				claimSlotSpy,
				readSlots,
				trackBotEventSpy,
				traceWorkflowTimelineSpy,
				recordOperationSpy,
				readCursorSpy,
				saveCursorSpy,
				listExecutionsSpy,
			]) {
				workflowSpy.mockRestore()
			}
		}
	} finally {
		await workflowTestEnvironment.teardown()
	}
}, 120000)
