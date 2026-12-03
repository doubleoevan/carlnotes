import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { DASHBOARD_REBUILD_SIGNAL } from "@carlnotes/contracts/dashboardWork"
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

/** Starts one nightly platform Dashboard build or coalesces changes into a running rebuild. */
export async function startPlatformDashboardWorkflow(lastDay: string, nightly: boolean) {
	const workflow = "buildPlatformDashboardWorkflow"
	if (nightly) {
		return startWorkflowOnce({
			workflow,
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: `platform-dashboard-${lastDay}`,
			args: [{ lastDay, nightly }],
			workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
		})
	}
	const client = await getClient()
	await withClientDeadline(client, () =>
		client.workflow.signalWithStart(workflow, {
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: "platform-dashboard-rebuild",
			args: [{ lastDay, nightly }],
			signal: DASHBOARD_REBUILD_SIGNAL,
			signalArgs: [lastDay],
		}),
	)
}
