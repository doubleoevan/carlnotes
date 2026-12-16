import { expect, test } from "bun:test"
import { DASHBOARD_REBUILD_SIGNAL } from "@carlnotes/contracts/dashboardWork"
import { createWorkflowTestEnvironment, runWithTestWorkers } from "./workflowTestFixtures"

test("only the newest rebuild requests missing notes, and nightly builds also write them", async () => {
	// create the worker environment and synchronization points
	const environment = await createWorkflowTestEnvironment()
	const taskQueue = "test-platform-dashboard"
	const started = Promise.withResolvers<void>()
	const release = Promise.withResolvers<void>()
	// track the days built and summaries written
	const days: string[] = []
	const aiSummaries: string[] = []
	try {
		await runWithTestWorkers(
			environment,
			[
				{
					taskQueue,
					workflowsPath: new URL("./buildDashboardSnapshots.ts", import.meta.url).pathname,
					activities: {
						buildPlatformDashboardActivity: async (day: string) => {
							days.push(day)
							if (days.length === 1) {
								started.resolve()
								await release.promise
							}
							return [{ window: "week" }, { window: "day" }]
						},
						writePlatformDashboardParagraphActivity: async ({ window }: { window: string }) => {
							aiSummaries.push(window)
						},
					},
				},
			],
			async () => {
				// All three changes arrive while the first build still holds its activity open.
				const workflow = environment.client.workflow
				const run = await workflow.start("buildPlatformDashboardWorkflow", {
					taskQueue,
					workflowId: "platform-dashboard-rebuild",
					args: [{ lastDay: "2026-11-01", nightly: false }],
				})
				// send rebuild signals while the first build waits
				await started.promise
				for (const day of ["2026-11-02", "2026-11-03", "2026-11-02"]) {
					await run.signal(DASHBOARD_REBUILD_SIGNAL, day)
				}
				// resume the workflow and check the completed days
				release.resolve()
				await run.result()
				expect(days).toEqual(["2026-11-01", "2026-11-03"])
				expect(aiSummaries).toEqual(["week", "day"])

				// verify the nightly run independently
				aiSummaries.length = 0
				await workflow.execute("buildPlatformDashboardWorkflow", {
					taskQueue,
					workflowId: "platform-dashboard-nightly",
					args: [{ lastDay: "2026-11-04", nightly: true }],
				})
				expect(aiSummaries).toEqual(["week", "day"])
			},
		)
	} finally {
		release.resolve()
		await environment.teardown()
	}
}, 120000)
