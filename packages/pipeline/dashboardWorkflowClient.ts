import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { DASHBOARD_REBUILD_SIGNAL } from "@carlnotes/contracts/dashboardWork"
import { loadPlatformDashboardPrompt } from "./platformDashboardParagraph"
import { getClient, startWorkflowOnce, withClientDeadline } from "./temporalClient"

// the Dashboard build's queue and name
export const DASHBOARD_TASK_QUEUE = "dashboard-snapshots"
const DASHBOARD_WORKFLOW = "buildDashboardSnapshotsWorkflow"

/**
 * Starts the nightly Dashboard build for the last completed UTC day. A build that ran or runs under that day's id is
 * not started again, and only a failed one is.
 */
export async function startDashboardSnapshotsWorkflow(lastDay: string): Promise<void> {
	await Promise.all([
		startPlatformDashboardWorkflow(lastDay, true),
		startWorkflowOnce({
			workflow: DASHBOARD_WORKFLOW,
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: `dashboard-snapshots-${lastDay}`,
			args: [{ lastDay }],
			workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
		}),
	])
}

/**
 * Starts one Dashboard's rebuild, named by the Dashboard, or signals the rebuild already running to build again once
 * its current build ends.
 */
export async function startDashboardRebuildWorkflow(subject: DashboardSubject, lastDay: string): Promise<void> {
	const client = await getClient()
	await withClientDeadline(client, () =>
		client.workflow.signalWithStart(DASHBOARD_WORKFLOW, {
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: `dashboard-rebuild-${subject.dashboardKind}-${subject.subjectId}`,
			args: [{ lastDay, subject }],
			signal: DASHBOARD_REBUILD_SIGNAL,
			signalArgs: [lastDay],
		}),
	)
}

/** Starts one scheduled build per completed day and prompt, or coalesces publication changes. */
export async function startPlatformDashboardWorkflow(lastDay: string, isScheduledBuild: boolean) {
	const workflow = "buildPlatformDashboardWorkflow"
	if (isScheduledBuild) {
		// pick up new wording on the next sweep without repeating an unchanged edition
		const prompt = await loadPlatformDashboardPrompt()
		return startWorkflowOnce({
			workflow,
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: `platform-dashboard-${lastDay}-${prompt.hash}`,
			args: [{ lastDay, nightly: true, prompt }],
			workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
		})
	}
	const client = await getClient()
	await withClientDeadline(client, () =>
		client.workflow.signalWithStart(workflow, {
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: "platform-dashboard-rebuild",
			args: [{ lastDay, nightly: false }],
			signal: DASHBOARD_REBUILD_SIGNAL,
			signalArgs: [lastDay],
		}),
	)
}
