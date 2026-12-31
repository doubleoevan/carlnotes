// starts the workflows of the unfinished Skill jobs, over a stubbed database and a stubbed Temporal client
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSelectionRow,
} from "@carlnotes/db/connectionPoolStub"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import { skillExtractions } from "@carlnotes/db/schema/packageSkills"
import * as monitoring from "@carlnotes/server/monitoring"
import { getTableColumns } from "drizzle-orm"
import * as temporalClient from "../temporalClient"
import { recoverSkillExtractions, startSkillExtractions } from "./startSkillExtractions"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// return the given jobs, each with its Topic's owner, for the read of the unfinished ones, and no row for any other query
function stubUnfinishedSkillJobs(skillJobs: { id: string; scanId?: string }[]): SentQuery[] {
	const skillJobColumns = { ...getTableColumns(skillExtractions), ownerId: "" }
	return stubConnectionPool(({ text }) =>
		text.includes('from "skill_extractions" inner join')
			? skillJobs.map((skillJob) =>
					toSelectionRow(skillJobColumns, { ...skillJob, topicId: "topic-1", ownerId: "owner-1" }),
				)
			: [],
	)
}

// record each workflow start in place of a call to Temporal, and fail the starts of the given workflow ids
function spyOnWorkflowStarts(startErrorByWorkflowId: Record<string, Error> = {}) {
	return spyOn(temporalClient, "startWorkflowOnce").mockImplementation(async ({ workflowId }) => {
		const startError = startErrorByWorkflowId[workflowId]
		if (startError) {
			throw startError
		}
	})
}

test("one sweep starts a workflow for every unfinished job, under the id that its Scan starts it under", async () => {
	stubUnfinishedSkillJobs([{ id: "guide:v1:hono" }, { id: "guide:v1:zod" }, { id: "scan:scan-1", scanId: "scan-1" }])
	spyOn(dailySpendCutoffs, "isUserPastDailySpendCutoff").mockResolvedValue(false)
	const startWorkflowOnceSpy = spyOnWorkflowStarts()

	// each job gets one start with its own id as the argument
	await recoverSkillExtractions()
	expect(startWorkflowOnceSpy.mock.calls.map(([workflowStart]) => workflowStart)).toEqual(
		[
			["skills-guide:v1:hono", "guide:v1:hono"],
			["skills-guide:v1:zod", "guide:v1:zod"],
			["skills-scan-1", "scan:scan-1"],
		].map(([workflowId, skillExtractionId]) => ({
			workflow: "extractSkillEntriesWorkflow",
			taskQueue: "skill-extractions",
			workflowId: workflowId as string,
			args: [skillExtractionId],
		})),
	)
})

test("a job that cannot start is reported, leaves the others to start, and starts in the next sweep", async () => {
	stubUnfinishedSkillJobs([{ id: "guide:v1:hono" }, { id: "guide:v1:zod" }])
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})
	const startError = new Error("the start was refused")
	const startWorkflowOnceSpy = spyOnWorkflowStarts({ "skills-guide:v1:hono": startError })

	// the first job's failure is reported with its id, and the second job starts
	await recoverSkillExtractions()
	expect(reportErrorSpy.mock.calls).toEqual([
		[startError, "worker", { operation: "skillEntries", skillExtractionId: "guide:v1:hono" }],
	])
	expect(startWorkflowOnceSpy).toHaveBeenCalledTimes(2)

	// the job is still unfinished, so the next sweep starts it again
	await recoverSkillExtractions()
	expect(startWorkflowOnceSpy.mock.calls[2]?.[0].workflowId).toBe("skills-guide:v1:hono")
})

test("a Temporal server that cannot be reached ends the starts after one report", async () => {
	stubUnfinishedSkillJobs([{ id: "guide:v1:hono" }, { id: "guide:v1:zod" }])
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})
	const connectError = new temporalClient.TemporalConnectError(new Error("Failed to connect before the deadline"))
	const startWorkflowOnceSpy = spyOnWorkflowStarts({ "skills-guide:v1:hono": connectError })

	// the second job is left to the next sweep
	await startSkillExtractions()
	expect(startWorkflowOnceSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
})

test("a Scan's job waits while its owner is past the day's spend cutoff, and a guide does not", async () => {
	stubUnfinishedSkillJobs([{ id: "scan:scan-1", scanId: "scan-1" }, { id: "guide:v1:hono" }])
	spyOn(dailySpendCutoffs, "isUserPastDailySpendCutoff").mockResolvedValue(true)
	const startWorkflowOnceSpy = spyOnWorkflowStarts()
	await startSkillExtractions()
	expect(startWorkflowOnceSpy.mock.calls.map(([workflowStart]) => workflowStart.workflowId)).toEqual([
		"skills-guide:v1:hono",
	])
})

test("a save starts the jobs of its own Topic alone", async () => {
	const sentQueries = stubUnfinishedSkillJobs([{ id: "guide:v1:hono" }])
	const startWorkflowOnceSpy = spyOnWorkflowStarts()
	await startSkillExtractions("topic-1")

	// one query reads the Topic's jobs
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toContain('"skill_extractions"."topic_id" = $')
	expect(sentQueries[0]?.values).toContain("topic-1")
	expect(startWorkflowOnceSpy).toHaveBeenCalledTimes(1)
})
