// the main queue group's Workers, one per task queue with its activities and its slots: the scans, the recordings,
// the emails, an Inspection's short writes, and every other queue outside films and an Inspection's long steps

import { ACCOUNT_CLOSE_TASK_QUEUE } from "@carlnotes/contracts/accountCloseWork"
import { INSPECTION_ENRICHMENT_TASK_QUEUE, INSPECTION_WRITE_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import {
	PERSONAL_SOURCES_EMAIL_TASK_QUEUE,
	PERSONAL_SOURCES_TASK_QUEUE,
} from "@carlnotes/contracts/personalSourcesWork"
import {
	PODCAST_EPISODE_ENCODE_TASK_QUEUE,
	PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_STANDARD_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_TASK_QUEUE,
	PODCAST_EPISODE_WRITE_TASK_QUEUE,
	RECENT_UPDATES_BOOKEND_TASK_QUEUE,
	TOPIC_POST_DISCUSSION_TASK_QUEUE,
} from "@carlnotes/contracts/podcastEpisodeWork"
import { SKILL_EXTRACTION_TASK_QUEUE } from "@carlnotes/contracts/skillExtractionWork"
import { TOPIC_MEMORY_TASK_QUEUE } from "@carlnotes/contracts/topicMemoryWork"
import { TOPIC_POST_TASK_QUEUE } from "@carlnotes/contracts/topicPostWork"
import { TOPIC_VIDEO_WRITE_TASK_QUEUE } from "@carlnotes/contracts/topicVideoWork"
import { DASHBOARD_TASK_QUEUE } from "@carlnotes/pipeline/dashboardWorkflowClient"
import { reportManualScanOverage } from "@carlnotes/pipeline/manualScanOverage"
import { PUSH_TASK_QUEUE } from "@carlnotes/pipeline/pushWorkflows"
import { SCAN_TASK_QUEUE, SCHEDULED_SCAN_TASK_QUEUE } from "@carlnotes/pipeline/scanWorkflowClient"
import { ATTACHMENT_TASK_QUEUE, SOURCE_TASK_QUEUE, TOPIC_IMAGE_TASK_QUEUE } from "@carlnotes/pipeline/temporalClient"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { podcastEncodeConcurrency, podcastScheduledChapterConcurrency } from "@carlnotes/server/podcastEpisodeSettings"
import { topicMemoryConcurrency } from "@carlnotes/server/topicMemorySettings"
import { runWithHeartbeat } from "./activityHeartbeat"
import type { CreateWorkerOptions } from "./temporalWorkers"
import * as dashboardActivities from "./workflows/buildDashboardSnapshotsActivities"
import * as accountCloseActivities from "./workflows/closeAccountActivities"
import * as inspectionEnrichmentActivities from "./workflows/inspectionEnrichmentActivities"
import * as attachmentActivities from "./workflows/processAttachmentActivities"
import * as topicPostActivities from "./workflows/publishTopicPostActivities"
import * as personalSourcesEmailActivities from "./workflows/receivePersonalSourcesEmailActivities"
import * as podcastEpisodeActivities from "./workflows/recordPodcastEpisodeActivities"
import * as topicVideoActivities from "./workflows/renderTopicVideoActivities"
import * as inspectionActivities from "./workflows/runInspectionActivities"
import { SCAN_CLOSING_TASK_QUEUE } from "./workflows/runTopicScan"
import * as scanActivities from "./workflows/runTopicScanActivities"
import * as sourceActivities from "./workflows/screenSourceActivities"
import * as pushActivities from "./workflows/sendPushNotificationsActivities"
import { SCAN_EMAIL_TASK_QUEUE } from "./workflows/sendScanEmail"
import * as scanEmailActivities from "./workflows/sendScanEmailActivities"
import * as personalSourcesActivities from "./workflows/summarizePersonalSourcesContextActivities"
import * as topicImageActivities from "./workflows/topicImageWorkflowActivities"
import * as topicMemoryActivities from "./workflows/topicMemoriesActivities"

// how many scan activities may run at once on this replica if SCAN_CONCURRENCY sets none. a Scan waits on fetches
// and model calls, so 24 at once, with the scheduled Scans' slots, took a fifth of a core and under 100 MB more than
// 16 did
const DEFAULT_SCAN_CONCURRENCY = 16

// how many scheduled scan activities may run at once on this replica beside those, if SCHEDULED_SCAN_CONCURRENCY sets
// none
const DEFAULT_SCHEDULED_SCAN_CONCURRENCY = 8

// how many closing writes may run at once on this replica
const SCAN_CLOSING_CONCURRENCY = 8

// how many activities the attachment Worker and the source-screen Worker may each run at once on this replica, if
// SCREEN_CONCURRENCY sets none
const DEFAULT_SCREEN_CONCURRENCY = 8

// how many scan email activities may run at once on this replica. a few keep each wait for a Resend slot short,
// and the rest of a burst waits in the Temporal queue
const SCAN_EMAIL_CONCURRENCY = 4

// how many push activities may run at once on this replica. each sends its chunks one after another, inside the push
// service's 600 a second per project, and the rest of a burst waits in the Temporal queue
const PUSH_CONCURRENCY = 4

// how many podcast episode activities may run at once on this replica, if PODCAST_RECORDING_CONCURRENCY sets none.
// the rest of a burst of recordings waits in the Temporal queue
const DEFAULT_PODCAST_RECORDING_CONCURRENCY = 16

// Reserve four slots for interactive recordings and settlement.
const RECENT_UPDATES_BOOKEND_CONCURRENCY = 4

// how many Dashboard build batches run at once on this replica. each reads a year of daily counts per Dashboard
const DASHBOARD_CONCURRENCY = 2

// how many of an Inspection's short writes may run at once on this replica: the stages, the comparison, and the email
const INSPECTION_WRITE_CONCURRENCY = 8

// how many account close activities run at once on this replica. each topic group activity deletes its topics one at
// a time
const ACCOUNT_CLOSE_CONCURRENCY = 2

// how many of a film's short writes may run at once on this replica: the row written once a render is queued, and the
// failure mark
const TOPIC_VIDEO_WRITE_CONCURRENCY = 8

// how many Skill jobs run at once on this replica: six in all on production's two replicas, and twelve at its most, four.
// each job waits on one model call at a time, and the calls share the provider's rate limit with the Inspections
const SKILL_EXTRACTION_CONCURRENCY = 3

// Apply the same per-process limit to every recording worker during a rolling deployment.
function limitRecordingSpeech(
	activities: typeof podcastEpisodeActivities,
	podcastRecordingConcurrency: number,
): typeof podcastEpisodeActivities {
	// Share the existing speech ceiling across new and legacy workers during rollout.
	const limitSpeech = createConcurrencyLimiter(podcastRecordingConcurrency)
	// Heartbeat while waiting for a provider slot and skip an attempt cancelled in the meantime.
	function withSpeechLimit<Args extends unknown[], Result>(
		record: (...args: Args) => Promise<Result>,
	): (...args: Args) => Promise<Result> {
		return (...args) =>
			runWithHeartbeat((signal) =>
				limitSpeech(() => {
					// Check cancellation before starting paid work.
					signal.throwIfAborted()
					return record(...args)
				}),
			)
	}
	return {
		...activities,
		recordPodcastEpisodeChapter: withSpeechLimit(activities.recordPodcastEpisodeChapter),
		recordTopicPostDiscussionAudioActivity: withSpeechLimit(activities.recordTopicPostDiscussionAudioActivity),
		recordRecentUpdatesVideoBookendActivity: withSpeechLimit(activities.recordRecentUpdatesVideoBookendActivity),
	}
}

/**
 * Creates the main queue group's Workers through the create function and returns them: recording dispatch, the scans,
 * an Inspection's short writes, and every queue outside films and an Inspection's long steps.
 */
export function createMainWorkers<CreatedWorker>(
	createWorker: (workerOptions: CreateWorkerOptions) => CreatedWorker,
): CreatedWorker[] {
	// the slots each setting gives, read when the Workers are created
	const scanConcurrency = toPositiveInteger(Bun.env.SCAN_CONCURRENCY, DEFAULT_SCAN_CONCURRENCY)
	const scheduledScanConcurrency = toPositiveInteger(
		Bun.env.SCHEDULED_SCAN_CONCURRENCY,
		DEFAULT_SCHEDULED_SCAN_CONCURRENCY,
	)
	const screenConcurrency = toPositiveInteger(Bun.env.SCREEN_CONCURRENCY, DEFAULT_SCREEN_CONCURRENCY)
	const podcastRecordingConcurrency = toPositiveInteger(
		Bun.env.PODCAST_RECORDING_CONCURRENCY,
		DEFAULT_PODCAST_RECORDING_CONCURRENCY,
	)
	const recordingActivities = limitRecordingSpeech(podcastEpisodeActivities, podcastRecordingConcurrency)
	return [
		// receive bounded mail independently of model calls and Scan slots
		createWorker({
			workflowsUrl: new URL("./workflows/receivePersonalSourcesEmail.ts", import.meta.url),
			activities: personalSourcesEmailActivities,
			taskQueue: PERSONAL_SOURCES_EMAIL_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: SCAN_EMAIL_CONCURRENCY,
		}),
		// rebuild private personal sources context independently of Scan and attachment slots
		createWorker({
			workflowsUrl: new URL("./workflows/summarizePersonalSourcesContext.ts", import.meta.url),
			activities: personalSourcesActivities,
			taskQueue: PERSONAL_SOURCES_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: screenConcurrency,
		}),
		// extracts an attachment's text and generates its context
		createWorker({
			workflowsUrl: new URL("./workflows/processAttachment.ts", import.meta.url),
			activities: attachmentActivities,
			taskQueue: ATTACHMENT_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: screenConcurrency,
		}),
		// runs one dispatched Scan: ingest and review
		createWorker({
			workflowsUrl: new URL("./workflows/runTopicScan.ts", import.meta.url),
			activities: scanActivities,
			taskQueue: SCAN_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: scanConcurrency,
		}),
		// runs the scheduled Scans on slots of their own, so a person's first or manual Scan never waits behind them
		createWorker({
			workflowsUrl: new URL("./workflows/runTopicScan.ts", import.meta.url),
			activities: scanActivities,
			taskQueue: SCHEDULED_SCAN_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: scheduledScanConcurrency,
		}),
		// updates topic memories on slots of their own, apart from the scan and recording slots
		createWorker({
			workflowsUrl: new URL("./workflows/topicMemories.ts", import.meta.url),
			activities: topicMemoryActivities,
			taskQueue: TOPIC_MEMORY_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: topicMemoryConcurrency(),
		}),
		// runs the Skill jobs on a queue of their own, so a topic memory update never waits behind a guide
		createWorker({
			workflowsUrl: new URL("./workflows/topicMemories.ts", import.meta.url),
			activities: { extractSkillEntriesActivity: topicMemoryActivities.extractSkillEntriesActivity },
			taskQueue: SKILL_EXTRACTION_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: SKILL_EXTRACTION_CONCURRENCY,
		}),
		// records a Scan's outcome: the closing writes on their own queue, with every scan activity registered
		createWorker({
			activities: { ...scanActivities, reportManualScanOverage },
			taskQueue: SCAN_CLOSING_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: SCAN_CLOSING_CONCURRENCY,
		}),
		// emails a completed Scan's outcome, one activity per Resend call
		createWorker({
			workflowsUrl: new URL("./workflows/sendScanEmail.ts", import.meta.url),
			activities: scanEmailActivities,
			taskQueue: SCAN_EMAIL_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: SCAN_EMAIL_CONCURRENCY,
		}),
		// pushes a Scan's new Findings and a room message's chat mentions to phones, then reads their receipts
		createWorker({
			workflowsUrl: new URL("./workflows/sendPushNotifications.ts", import.meta.url),
			activities: pushActivities,
			taskQueue: PUSH_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: PUSH_CONCURRENCY,
		}),
		// records a succeeded Scan's Podcast Episode, one activity per script call and per chapter
		createWorker({
			workflowsUrl: new URL("./workflows/recordPodcastEpisode.ts", import.meta.url),
			activities: recordingActivities,
			taskQueue: PODCAST_EPISODE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: podcastRecordingConcurrency,
		}),
		// Start new Discussions on their own workflow and activity slots.
		createWorker({
			workflowsUrl: new URL("./workflows/recordTopicPostDiscussion.ts", import.meta.url),
			activities: {
				writeTopicPostDiscussionScriptActivity: recordingActivities.writeTopicPostDiscussionScriptActivity,
				recordTopicPostDiscussionAudioActivity: recordingActivities.recordTopicPostDiscussionAudioActivity,
				failTopicPostDiscussionActivity: recordingActivities.failTopicPostDiscussionActivity,
			},
			taskQueue: TOPIC_POST_DISCUSSION_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: 4,
		}),
		// Give chapter speech and short writes independent slots without another workflow poller.
		createWorker({
			activities: recordingActivities,
			taskQueue: PODCAST_EPISODE_STANDARD_CHAPTER_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: Math.min(6, podcastRecordingConcurrency),
		}),
		createWorker({
			activities: recordingActivities,
			taskQueue: PODCAST_EPISODE_WRITE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: 4,
		}),
		// Keep interactive intros and outros out of the script backlog.
		createWorker({
			activities: recordingActivities,
			taskQueue: RECENT_UPDATES_BOOKEND_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: RECENT_UPDATES_BOOKEND_CONCURRENCY,
		}),
		// records a scheduled Scan's chapters on their own queue, with every recording activity registered and no workflow
		// bundle, so a chapter that waits for speech capacity never holds a recording slot
		createWorker({
			activities: podcastEpisodeActivities,
			taskQueue: PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: podcastScheduledChapterConcurrency(),
		}),
		// joins and encodes a podcast episode's audio on a queue of its own, with every recording activity registered
		// and no workflow bundle, so encodes that arrive together wait for a core instead of sharing one
		createWorker({
			activities: podcastEpisodeActivities,
			taskQueue: PODCAST_EPISODE_ENCODE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: podcastEncodeConcurrency(),
		}),
		// writes a film's row once its render is queued and marks a failed film, on a queue of their own with no workflow
		// bundle, so neither write waits behind a render or for a film replica
		createWorker({
			activities: {
				saveTopicPodcastEpisodeVideoRenderingActivity:
					topicVideoActivities.saveTopicPodcastEpisodeVideoRenderingActivity,
				markTopicPodcastEpisodeVideoFailedActivity: topicVideoActivities.markTopicPodcastEpisodeVideoFailedActivity,
			},
			taskQueue: TOPIC_VIDEO_WRITE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: TOPIC_VIDEO_WRITE_CONCURRENCY,
		}),
		// draws a topic's image, one scene call and one image call then the store, and runs the backfill over them
		createWorker({
			workflowsUrl: new URL("./workflows/topicImageWorkflows.ts", import.meta.url),
			activities: topicImageActivities,
			taskQueue: TOPIC_IMAGE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: screenConcurrency,
		}),
		// runs what follows a Topic Post's publish: its summary and the start of its image's render
		createWorker({
			workflowsUrl: new URL("./workflows/publishTopicPost.ts", import.meta.url),
			activities: topicPostActivities,
			taskQueue: TOPIC_POST_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: screenConcurrency,
		}),
		// fetches a url Source's page to check that it can be read
		createWorker({
			workflowsUrl: new URL("./workflows/screenSource.ts", import.meta.url),
			activities: sourceActivities,
			taskQueue: SOURCE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: screenConcurrency,
		}),
		// writes an Inspection's stages, findings, success, and email on a queue of its own with no workflow bundle, so
		// none waits behind a finding pass for a slot or for an inspection replica
		createWorker({
			activities: inspectionActivities,
			taskQueue: INSPECTION_WRITE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: INSPECTION_WRITE_CONCURRENCY,
		}),
		// Reserve four slots for model calls and keep old tasks registered on inspection-writes.
		createWorker({
			activities: inspectionEnrichmentActivities,
			taskQueue: INSPECTION_ENRICHMENT_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: 4,
		}),
		// builds the Dashboards' snapshots, nightly and after a change to who may see a Dashboard's items
		createWorker({
			workflowsUrl: new URL("./workflows/buildDashboardSnapshots.ts", import.meta.url),
			activities: dashboardActivities,
			taskQueue: DASHBOARD_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: DASHBOARD_CONCURRENCY,
		}),
		// closes an account: its owned topics a group of four at a time, their pages and Dashboards, then its row
		createWorker({
			workflowsUrl: new URL("./workflows/closeAccount.ts", import.meta.url),
			activities: accountCloseActivities,
			taskQueue: ACCOUNT_CLOSE_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: ACCOUNT_CLOSE_CONCURRENCY,
		}),
	]
}
