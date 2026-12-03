import { expect, test } from "bun:test"
import { DASHBOARD_REBUILD_SIGNAL } from "@carlnotes/contracts/dashboardWork"
import { createWorkflowTestEnvironment, runWithTestWorkers } from "./workflowTestFixtures"

test("platform rebuild signals coalesce at the newest day, and only the nightly run requests paragraphs", async () => {
	const environment = await createWorkflowTestEnvironment()
	const taskQueue = "test-platform-dashboard"
	const started = Promise.withResolvers<void>()
	const release = Promise.withResolvers<void>()
	const days: string[] = []
	const paragraphs: string[] = []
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
							paragraphs.push(window)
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
				await started.promise
				for (const day of ["2026-11-02", "2026-11-03", "2026-11-02"]) {
					await run.signal(DASHBOARD_REBUILD_SIGNAL, day)
				}
				release.resolve()
				await run.result()
				expect(days).toEqual(["2026-11-01", "2026-11-03"])
				expect(paragraphs).toEqual([])
				await workflow.execute("buildPlatformDashboardWorkflow", {
					taskQueue,
					workflowId: "platform-dashboard-nightly",
					args: [{ lastDay: "2026-11-04", nightly: true }],
				})
				expect(paragraphs).toEqual(["week", "day"])
			},
		)
	} finally {
		release.resolve()
		await environment.teardown()
	}
}, 120000)
