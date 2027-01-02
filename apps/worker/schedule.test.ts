// schedule tests: a sweep stage that throws, and the sweep without the budget reset
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as jobLease from "@carlnotes/db/jobLease"
import * as sessions from "@carlnotes/db/sessions"
import * as userStorage from "@carlnotes/db/userStorage"
import * as dashboardWorkflows from "@carlnotes/pipeline/dashboardWorkflowClient"
import * as firecrawlCredit from "@carlnotes/pipeline/firecrawlCredit"
import * as skillExtraction from "@carlnotes/pipeline/packageSkills/startSkillExtractions"
import * as pendingVectors from "@carlnotes/pipeline/pendingTopicVectors"
import * as recentUpdatesVideoRecordings from "@carlnotes/pipeline/podcast/recentUpdatesVideoRecording"
import * as uncheckedImageChecks from "@carlnotes/pipeline/uncheckedImageChecks"
import * as monitoring from "@carlnotes/server/monitoring"
import * as dailySpend from "./dailySpend"
import * as notificationsEmails from "./notificationsEmails"
import * as reportReminders from "./reportReminders"
import * as pendingObjectDeletions from "./retryPendingObjectDeletions"
import * as dailyCounts from "./saveDailyCounts"
import { createSweepTick, runSweep } from "./schedule"
import * as viewerCounts from "./syncViewerCounts"

// put each spied function and the connection pool's own query back after each test, whether its assertions pass or not
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// one stage's failure is reported, and every stage after it still runs
test("a sweep whose leased stage throws still saves the daily counts and reports the day's spend", async () => {
	// the sweep's own lease cannot be taken, and the viewer count sync's lease runs its task
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(jobLease, "runWithJobLease").mockImplementation(async ({ jobName, runTask }) => {
		if (jobName === "scheduled-scan-sweep") {
			throw new Error("the database is unreachable")
		}
		return runTask(new AbortController().signal)
	})

	// a stage that records its name and does none of its work
	const ranStageNames: string[] = []
	const recordStage = (stageName: string) => async (): Promise<never> => {
		ranStageNames.push(stageName)
		return undefined as never
	}

	// Record the repair step without dispatching any paid work.
	spyOn(skillExtraction, "recoverSkillExtractions").mockImplementation(recordStage("Skill entries"))

	// the stages after the leased sweep, each recorded
	spyOn(viewerCounts, "copyViewerCounts").mockImplementation(recordStage("viewer counts"))
	spyOn(dailyCounts, "saveDailyCounts").mockImplementation(recordStage("daily counts"))
	spyOn(userStorage, "refreshUserStorageTotals").mockImplementation(recordStage("user storage"))
	spyOn(pendingVectors, "retryPendingTopicVectors").mockImplementation(recordStage("Topic vectors"))
	spyOn(pendingObjectDeletions, "retryPendingObjectDeletions").mockImplementation(recordStage("object deletions"))
	spyOn(recentUpdatesVideoRecordings, "deleteExpiredRecentUpdatesVideoRecordings").mockImplementation(
		recordStage("expired recent updates video recordings"),
	)
	spyOn(sessions, "deleteExpiredSessions").mockImplementation(recordStage("expired sessions"))
	spyOn(uncheckedImageChecks, "checkUncheckedImages").mockImplementation(recordStage("unchecked images"))
	spyOn(reportReminders, "remindOpenReports").mockImplementation(recordStage("report reminders"))

	// the emails throw too, and the two stages after them are recorded
	spyOn(notificationsEmails, "sendNotificationsEmails").mockRejectedValue(new Error("the email read failed"))
	spyOn(dashboardWorkflows, "startDashboardSnapshotsWorkflow").mockImplementation(recordStage("dashboard build"))
	spyOn(dailySpend, "reportDailySpend").mockImplementation(recordStage("daily spend"))
	spyOn(firecrawlCredit, "reportFirecrawlCreditSpent").mockImplementation(recordStage("firecrawl credit"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const failedStageNames = await runSweep()

	// both failed stages are named and reported under their own stage, and every other stage ran
	expect(failedStageNames).toEqual(["scheduled scans", "notifications emails"])
	expect(
		reportErrorSpy.mock.calls.map(([reportedError, stage, extra]) => [(reportedError as Error).message, stage, extra]),
	).toEqual([
		["the database is unreachable", "scheduled-scan", { sweepStage: "scheduled scans" }],
		["the email read failed", "email", { emailKind: "notifications", sweepStage: "notifications emails" }],
	])
	expect(ranStageNames).toEqual([
		"Skill entries",
		"viewer counts",
		"daily counts",
		"expired sessions",
		"expired recent updates video recordings",
		"user storage",
		"Topic vectors",
		"object deletions",
		"unchecked images",
		"report reminders",
		"dashboard build",
		"daily spend",
		"firecrawl credit",
	])
})

test("a slow interval sweep skips ticks until it settles and a failed sweep releases the next tick", async () => {
	// Hold the first sweep through three ticks.
	const slowSweep = Promise.withResolvers<string[]>()
	const sweep = mock(async (): Promise<string[]> => [])
		.mockReturnValueOnce(slowSweep.promise)
		.mockRejectedValueOnce(new Error("failed"))
	const warn = spyOn(console, "warn").mockImplementation(() => {})
	const tick = createSweepTick(sweep)
	// Check that every skipped tick logs its reason.
	const first = tick()
	await Promise.all([tick(), tick(), tick()])
	expect(warn).toHaveBeenCalledTimes(3)
	expect(sweep).toHaveBeenCalledTimes(1)

	// Finish the slow sweep, fail one, and check the timer can still start another.
	slowSweep.resolve([])
	await first
	await expect(tick()).rejects.toThrow("failed")
	await tick()
	expect(sweep).toHaveBeenCalledTimes(3)
})

// the monthly budget reset runs as its own daily job, so the sweep's source never names resetMonthlyBudgets
test("the sweep never calls the monthly budget reset", async () => {
	const scheduleSource = await Bun.file(new URL("./schedule.ts", import.meta.url)).text()
	expect(scheduleSource).not.toContain("resetMonthlyBudgets")
})
