// the Dashboard build: the nightly run over every Dashboard with daily count rows in the window, or one Dashboard's
// rebuild after a change to who may see its items, which builds again for each change signaled while it runs. the
// nightly run also deletes daily count rows past the retention

import { toChunks } from "@carlnotes/contracts/arrays"
import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { DASHBOARD_REBUILD_SIGNAL } from "@carlnotes/contracts/dashboardWork"
import type { PlatformDashboardPrompt } from "@carlnotes/pipeline/platformDashboardAiSummary"
import type { RestoredInspectionTopic } from "@carlnotes/pipeline/restoredInspectionTopics"
import {
	continueAsNew,
	defineSignal,
	isCancellation,
	log,
	patched,
	proxyActivities,
	setHandler,
	workflowInfo,
} from "@temporalio/workflow"
import type * as activities from "./buildDashboardSnapshotsActivities"
import type { ChangedDashboardSummary } from "./buildDashboardSnapshotsActivities"

// how many Dashboards one build activity takes, and how many changed summaries one AI summary or share image activity
// takes. the writer allows two 30-second attempts and backoff per summary
const BATCH_SIZE = 25

// the listing and the retention delete are short, and a batch reads a year of daily counts for each of its Dashboards
const LIST_TIMEOUT_MS = 5 * 60 * 1000
const BUILD_TIMEOUT_MS = 15 * 60 * 1000
const ATTEMPTS = 3

/** Refresh caches, Dashboards and vectors after a GitHub reconnect. */
export async function refreshRestoredTopics(restoredTopics: RestoredInspectionTopic[]): Promise<void> {
	for (const batch of toChunks(restoredTopics, BATCH_SIZE)) {
		await refreshRestoredInspectionTopics(batch)
	}
}

// the build's input: the last completed UTC day, the one Dashboard a rebuild names, and for a later page of the nightly
// build the last Dashboard of the page before
export type BuildDashboardSnapshotsWorkflowInput = {
	lastDay: string
	subject?: DashboardSubject
	afterSubject?: DashboardSubject
}

// the listing and the retention delete may retry
const { listDashboardSubjectPageActivity, listDashboardSubjectsActivity, deleteExpiredDailyCountsActivity } =
	proxyActivities<typeof activities>({
		startToCloseTimeout: LIST_TIMEOUT_MS,
		retry: { maximumAttempts: ATTEMPTS },
	})

// a batch's build and the share images may retry. a second write of an unchanged snapshot or image changes nothing
const { refreshRestoredInspectionTopics, buildDashboardSnapshotsActivity, drawDashboardShareImagesActivity } =
	proxyActivities<typeof activities>({
		startToCloseTimeout: BUILD_TIMEOUT_MS,
		retry: { maximumAttempts: ATTEMPTS },
	})

// run each batch once and let the writer retry individual model calls within their allowances
const { writeDashboardParagraphsActivity: writeDashboardAiSummariesActivity } = proxyActivities<typeof activities>({
	startToCloseTimeout: 30 * 60 * 1000,
	retry: { maximumAttempts: 1 },
})

// the signal a running rebuild gets for each later change, with the last completed day at that change
const rebuildRequested = defineSignal<[string]>(DASHBOARD_REBUILD_SIGNAL)

/**
 * Builds the snapshots of one Dashboard, or of every Dashboard with daily count rows in the window, then writes the
 * changed summaries' AI summaries and draws their share images. The nightly build takes a page of Dashboards at a time
 * and continues as new for the next page.
 */
export async function buildDashboardSnapshotsWorkflow({
	lastDay,
	subject,
	afterSubject,
}: BuildDashboardSnapshotsWorkflowInput): Promise<void> {
	if (subject) {
		return rebuildDashboard(subject, lastDay)
	}

	// one page of the Dashboards with daily count rows. a build that started before the listing was paged takes them all
	const { subjects, nextAfterSubject } = patched("dashboard-subject-pages")
		? await listDashboardSubjectPageActivity({ lastDay, afterSubject })
		: { subjects: await listDashboardSubjectsActivity(lastDay), nextAfterSubject: undefined }

	// the page's snapshots, a batch at a time
	const changedSummaries: ChangedDashboardSummary[] = []
	for (const batchSubjects of toChunks(subjects, BATCH_SIZE)) {
		changedSummaries.push(...(await buildDashboardSnapshotsActivity({ subjects: batchSubjects, lastDay })))
	}

	// the page's changed AI summaries and share images, then the next page in a fresh history
	await finishChangedSummaries(changedSummaries, lastDay)
	if (nextAfterSubject) {
		return continueAsNew<typeof buildDashboardSnapshotsWorkflow>({ lastDay, afterSubject: nextAfterSubject })
	}

	// the daily count rows past the retention, after the last page
	await deleteExpiredDailyCountsActivity(lastDay)
}

// build one Dashboard, then build it again for each change signaled during a build, on the last completed day that the
// latest change names. a build that loaded the daily counts before a change skips its write, and the next build writes
async function rebuildDashboard(subject: DashboardSubject, lastDay: string): Promise<void> {
	// the start's own signal reaches the handler before the first build, and each build clears the request it serves
	let rebuildLastDay = lastDay
	let isRebuildRequested = false
	setHandler(rebuildRequested, (requestedLastDay) => {
		rebuildLastDay = requestedLastDay
		isRebuildRequested = true
	})

	do {
		// build, then write the AI summaries and draw the share images
		isRebuildRequested = false
		const changedSummaries = await buildDashboardSnapshotsActivity({ subjects: [subject], lastDay: rebuildLastDay })
		await finishChangedSummaries(changedSummaries, rebuildLastDay)

		// a long run of changes builds on in a fresh history
		if (isRebuildRequested && workflowInfo().continueAsNewSuggested) {
			return continueAsNew<typeof buildDashboardSnapshotsWorkflow>({ lastDay: rebuildLastDay, subject })
		}
	} while (isRebuildRequested)
}

// Write AI summaries and draw share images in batches. Log a failed batch so the others can finish.
async function finishChangedSummaries(changedSummaries: ChangedDashboardSummary[], lastDay: string): Promise<void> {
	for (const batchSummaries of toChunks(changedSummaries, BATCH_SIZE)) {
		await runBatchActivity("AI summary", () =>
			writeDashboardAiSummariesActivity({ changedSummaries: batchSummaries, lastDay }),
		)
		await runBatchActivity("share image", () => drawDashboardShareImagesActivity(batchSummaries))
	}
}

// run one batch's activity, and log a failure other than a cancellation
async function runBatchActivity(batchName: string, runActivity: () => Promise<unknown>): Promise<void> {
	try {
		await runActivity()
	} catch (error) {
		// a cancelled build stops here, and the next batch runs after any other failure
		if (isCancellation(error)) {
			throw error
		}
		log.warn(`a dashboard ${batchName} batch failed`, { error: String(error) })
	}
}

/** Builds both editions for a new day, a prompt change or a change to public content. */
export async function buildPlatformDashboardWorkflow({
	lastDay,
	nightly: isScheduledBuild,
	prompt,
}: {
	lastDay: string
	nightly: boolean
	prompt?: PlatformDashboardPrompt
}): Promise<void> {
	const { buildPlatformDashboardActivity } = proxyActivities<typeof activities>({
		startToCloseTimeout: BUILD_TIMEOUT_MS,
		retry: { maximumAttempts: ATTEMPTS },
	})
	const { writePlatformDashboardParagraphActivity: writePlatformDashboardAiSummaryActivity } = proxyActivities<
		typeof activities
	>({
		startToCloseTimeout: BUILD_TIMEOUT_MS,
		retry: { maximumAttempts: 1 },
	})
	// keep the latest requested day even if signals arrive out of order
	let requested = false
	setHandler(rebuildRequested, (day) => {
		if (day > lastDay) {
			lastDay = day
		}
		requested = true
	})
	// consume pending requests before each build
	do {
		requested = false
		const jobs = await buildPlatformDashboardActivity(lastDay, isScheduledBuild, prompt)
		// let a pending rebuild supply the newest facts before calling the model
		if (isScheduledBuild || patched("platform-dashboard-rebuild-paragraphs")) {
			for (const job of jobs) {
				// skip remaining summaries when another unscheduled rebuild is pending
				if (!isScheduledBuild && requested) {
					break
				}
				// run the summary activity for this job
				await runBatchActivity("platform Dashboard AI summary", () => writePlatformDashboardAiSummaryActivity(job))
			}
		}
		// continue pending work in a new execution if needed
		if (requested && workflowInfo().continueAsNewSuggested) {
			return continueAsNew<typeof buildPlatformDashboardWorkflow>({ lastDay, nightly: false })
		}
	} while (requested)
}
