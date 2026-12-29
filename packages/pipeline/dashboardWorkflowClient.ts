import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { DASHBOARD_REBUILD_SIGNAL } from "@carlnotes/contracts/dashboardWork"
import { DAY_MS, MINUTE_MS } from "@carlnotes/contracts/time"
import { openSubjectDashboardBudget } from "@carlnotes/db/dashboardAiSummaryBudget"
import { loadPlatformDashboardPrompt } from "./platformDashboardAiSummary"
import { getClient, readWorkflowStatus, startWorkflowOnce, withClientDeadline } from "./temporalClient"

// the Dashboard build's queue and name
export const DASHBOARD_TASK_QUEUE = "dashboard-snapshots"
const DASHBOARD_WORKFLOW = "buildDashboardSnapshotsWorkflow"
const PUBLIC_DASHBOARD_WAIT_MS = 15 * MINUTE_MS

/**
 * Starts the nightly Dashboard build for the last completed UTC day. A build that ran or runs under that day's id is
 * not started again, and only a failed one is.
 */
export async function startDashboardSnapshotsWorkflow(lastDay: string): Promise<void> {
	// give both public windows the first calls and retry a failed budget opening on the next sweep
	let canWriteSubjectSummaries = false
	try {
		const platformWorkflowId = await startPlatformDashboardWorkflow(lastDay, true)
		if (platformWorkflowId && (await readWorkflowStatus(platformWorkflowId)) === "COMPLETED") {
			canWriteSubjectSummaries = await openSubjectDashboardBudget(lastDay)
		}
	} finally {
		// keep snapshots, share images and retention moving after a stalled public build
		const snapshotStartDeadlineMs = Date.parse(lastDay) + DAY_MS + PUBLIC_DASHBOARD_WAIT_MS
		if (canWriteSubjectSummaries || Date.now() >= snapshotStartDeadlineMs) {
			await startWorkflowOnce({
				workflow: DASHBOARD_WORKFLOW,
				taskQueue: DASHBOARD_TASK_QUEUE,
				workflowId: `dashboard-snapshots-${lastDay}`,
				args: [{ lastDay }],
				workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
			})
		}
	}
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

/**
 * Returns the scheduled platform build ID or signals a rebuild after publication.
 */
export async function startPlatformDashboardWorkflow(
	lastDay: string,
	isScheduledBuild: boolean,
): Promise<string | undefined> {
	const workflow = "buildPlatformDashboardWorkflow"
	if (isScheduledBuild) {
		// pick up new wording on the next sweep without repeating an unchanged edition
		const prompt = await loadPlatformDashboardPrompt()
		const workflowId = `platform-dashboard-${lastDay}-${prompt.hash}`
		await startWorkflowOnce({
			workflow,
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId,
			args: [{ lastDay, nightly: true, prompt }],
			workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
		})
		return workflowId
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
	return undefined
}
