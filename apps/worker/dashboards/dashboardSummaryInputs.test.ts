import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as writer from "@carlnotes/pipeline/dashboardAiSummary"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	drawDashboardShareImagesActivity,
	writeDashboardParagraphsActivity,
} from "../workflows/buildDashboardSnapshotsActivities"

const lastDay = "2026-11-10"
const subject = { dashboardKind: "topicDashboard", subjectId: "user-1" } as const
const changedSummaries = (["public", "full"] as const).map((accessLevel) => ({ ...subject, accessLevel }))

afterEach(() => {
	// Restore database and cache connections.
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test("a failed Dashboard batch retries each summary and isolates a failed subject", async () => {
	// Return only the full summary on retry.
	stubRedisClient()
	const report = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const write = spyOn(writer, "writeDashboardAiSummaries").mockResolvedValue({ topic: "A note" })
	let reads = 0
	// Reject the combined read and the first individual retry.
	stubConnectionPool(({ text }) => {
		if (!text.startsWith("select")) {
			return [["full"]]
		}
		if (++reads <= 2) {
			throw Error("read failed")
		}
		// Return the full summary after the failed public retry.
		const body = { ...subject, viewerCount: 1 }
		return [["full", "hash", "summary", "full", body, null, subject.dashboardKind, subject.subjectId]]
	})

	// Report the public failure and save the other summary.
	expect(await writeDashboardParagraphsActivity({ lastDay, changedSummaries })).toBe(1)
	expect(reads).toBe(3)
	expect(report).toHaveBeenCalledTimes(1)
	expect(report.mock.calls[0]?.[2]).toEqual(changedSummaries[0])
	expect(write).toHaveBeenCalledTimes(1)
})

test("one failed page of public images reports each subject and still reads the next page", async () => {
	// Fail the first page of 50 and return no images for the next one.
	const report = spyOn(monitoring, "reportError").mockImplementation(() => {})
	let reads = 0
	stubConnectionPool(() => {
		if (++reads === 1) {
			throw Error("image page failed")
		}
		return []
	})

	// Check the order of every affected subject.
	const subjects = Array.from({ length: 51 }, (_, i) => ({
		...subject,
		subjectId: "user-" + i,
		accessLevel: "public" as const,
	}))
	await drawDashboardShareImagesActivity(subjects)
	expect(reads).toBe(2)
	expect(report.mock.calls.map((call) => call[2])).toEqual(subjects.slice(0, 50))
})

test("a public prompt excludes private rankings and an exhausted budget prevents another batch", async () => {
	// Return a public summary alongside a private chart and another subject's data.
	stubRedisClient()
	const privateBody = { bars: [{ title: "Private", count: 2 }], pins: [], trends: {} }
	const body = { ...subject, viewerCount: 1 }
	const queries = stubConnectionPool(() => [
		["public", "hash", "summary", "public", body, null, subject.dashboardKind, subject.subjectId],
		["private", "hash", "topic", "full", privateBody, null, subject.dashboardKind, subject.subjectId],
		["other", "hash", "finding", "public", privateBody, null, subject.dashboardKind, "user-2"],
	])

	// Try only the first prompt before the shared budget runs out.
	spyOn(writer, "takeDashboardAiSummaryAllowance").mockResolvedValue("sharedBudgetUnavailable")
	const write = spyOn(writer, "writeDashboardAiSummaries").mockImplementation(async (_input, take) => {
		await take?.()
		return {}
	})
	const subjects = Array.from({ length: 12 }, () => changedSummaries).flat()
	expect(await writeDashboardParagraphsActivity({ lastDay, changedSummaries: subjects })).toBe(0)

	// Stop within the first group and keep both unrelated rankings out.
	expect(write).toHaveBeenCalledTimes(1)
	expect(JSON.stringify(write.mock.calls[0]?.[0])).not.toContain("Private")
	expect(queries).toHaveLength(1)
})
