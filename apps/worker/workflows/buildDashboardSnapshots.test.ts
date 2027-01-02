// tests of the nightly Dashboard build's pages: each page builds, finishes its changed summaries, and starts the next
// page in a fresh history, and the retention delete runs once after the last
import { expect, test } from "bun:test"
import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import type { RestoredInspectionTopic } from "@carlnotes/pipeline/restoredInspectionTopics"
import { createWorkflowTestEnvironment, runWithTestWorkers } from "./workflowTestFixtures"

const NIGHTLY_QUEUE = "test-dashboard-snapshots"

test("a reconnect refreshes every restored Topic in ordered batches", async () => {
	// Give the refresh a full batch and one partial batch.
	const restoredTopics = Array.from(
		{ length: 40 },
		(_, index): RestoredInspectionTopic => ({
			topicId: String(index),
			ownerId: "owner",
			teamId: null,
			previousVisibility: "private",
		}),
	)
	const batches: RestoredInspectionTopic[][] = []
	const environment = await createWorkflowTestEnvironment()

	// Record each activity call through the same entry point the worker loads.
	try {
		await runWithTestWorkers(
			environment,
			[
				{
					taskQueue: NIGHTLY_QUEUE,
					workflowsPath: new URL("./buildDashboardSnapshots.ts", import.meta.url).pathname,
					activities: {
						refreshRestoredInspectionTopics: async (topics: RestoredInspectionTopic[]) => {
							batches.push(topics)
						},
					},
				},
			],
			async () => {
				await environment.client.workflow.execute("refreshRestoredTopics", {
					taskQueue: NIGHTLY_QUEUE,
					workflowId: "test-restored-topics",
					args: [restoredTopics],
				})
			},
		)
	} finally {
		await environment.teardown()
	}
	expect(batches).toEqual([restoredTopics.slice(0, 25), restoredTopics.slice(25)])
}, 120_000)

test("the nightly build takes one page of Dashboards per run and deletes expired counts once", async () => {
	// 60 Dashboards in two pages, with the calls each activity gets
	const subjects = Array.from({ length: 60 }, (_, i): DashboardSubject => {
		return { dashboardKind: "topicDashboard", subjectId: `user-${String(i).padStart(2, "0")}` }
	})
	const activityCalls: string[] = []
	const environment = await createWorkflowTestEnvironment()
	try {
		await runWithTestWorkers(
			environment,
			[
				{
					taskQueue: NIGHTLY_QUEUE,
					workflowsPath: new URL("./buildDashboardSnapshots.ts", import.meta.url).pathname,
					activities: {
						// the first 40 Dashboards, then the rest
						listDashboardSubjectPageActivity: async ({ afterSubject }: { afterSubject?: DashboardSubject }) => {
							activityCalls.push(`list after ${afterSubject?.subjectId ?? "none"}`)
							return afterSubject
								? { subjects: subjects.slice(40) }
								: { subjects: subjects.slice(0, 40), nextAfterSubject: subjects[39] }
						},
						// every build changes its batch's first summary
						buildDashboardSnapshotsActivity: async ({ subjects }: { subjects: DashboardSubject[] }) => {
							activityCalls.push(`build ${subjects.length}`)
							return subjects.slice(0, 1).map((subject) => ({ ...subject, accessLevel: "public" }))
						},
						writeDashboardParagraphsActivity: async ({ changedSummaries }: { changedSummaries: unknown[] }) => {
							activityCalls.push(`write ${changedSummaries.length}`)
						},
						drawDashboardShareImagesActivity: async () => {},
						deleteExpiredDailyCountsActivity: async () => {
							activityCalls.push("delete")
						},
					},
				},
			],
			async () => {
				await environment.client.workflow.execute("buildDashboardSnapshotsWorkflow", {
					taskQueue: NIGHTLY_QUEUE,
					workflowId: "dashboard-snapshots-2026-12-20",
					args: [{ lastDay: "2026-12-20" }],
				})
			},
		)
	} finally {
		await environment.teardown()
	}

	// the first page's two batches finish before the second page is listed
	expect(activityCalls).toEqual([
		"list after none",
		"build 25",
		"build 15",
		"write 2",
		"list after user-39",
		"build 20",
		"write 1",
		"delete",
	])
}, 120_000)
