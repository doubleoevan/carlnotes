import {
	ActivityFailure,
	ContinueAsNew,
	isCancellation,
	ParentClosePolicy,
	proxySinks,
	TemporalFailure,
	TimeoutFailure,
	type WorkflowInterceptorsFactory,
	workflowInfo,
} from "@temporalio/workflow"

type WorkflowStage = { name: string; start: number; end: number; count: number; failed: number }
export type WorkflowTimeline = {
	start: number
	end: number
	outcome: "succeeded" | "failed" | "partial" | "stopped" | "skipped" | "continued"
	stages: WorkflowStage[]

	// link the run to its parent or previous execution in the worker
	measurements?: Record<string, number>
	parentRunId?: string
	previousRunId?: string
	hasPublishedEpisode?: boolean
}
const telemetrySink = proxySinks<{
	telemetry: { finish: (workflowTimeline: WorkflowTimeline) => void; timeout: (activity: string) => void }
}>()

// reconstruct intervals on replay without recording arguments, results or workflow commands
export const interceptors: WorkflowInterceptorsFactory = () => {
	// keep the outcome and stage counts local to this workflow run
	const stagesByName = new Map<string, WorkflowStage>()
	let hasPublishedEpisode = false
	let terminalOutcome: WorkflowTimeline["outcome"] = "succeeded"

	// group repeated calls into one stage interval
	function enterStage(stageName: string): WorkflowStage {
		const workflowStage = stagesByName.get(stageName) ?? {
			name: stageName,
			start: Date.now(),
			end: Date.now(),
			count: 0,
			failed: 0,
		}
		workflowStage.count++
		stagesByName.set(stageName, workflowStage)
		return workflowStage
	}

	// observe workflow execution and the work it schedules
	return {
		inbound: [
			{
				async execute(workflowInput, executeWorkflow): ReturnType<typeof executeWorkflow> {
					// exclude time spent in previous runs of a continued workflow
					const workflowStartedAtMs = workflowInfo().runStartTime.getTime()
					let isTerminalWorkflow = true
					try {
						return await executeWorkflow(workflowInput)
					} catch (workflowError) {
						// distinguish a terminal failure from a retryable workflow task
						isTerminalWorkflow =
							workflowError instanceof TemporalFailure ||
							workflowError instanceof ContinueAsNew ||
							isCancellation(workflowError)
						// distinguish a continuation from a cancellation or failure
						terminalOutcome =
							workflowError instanceof ContinueAsNew
								? "continued"
								: isCancellation(workflowError)
									? "stopped"
									: "failed"
						throw workflowError
					} finally {
						// report terminal activations through the worker sink that suppresses replays
						if (isTerminalWorkflow) {
							telemetrySink.telemetry.finish({
								start: workflowStartedAtMs,
								end: Date.now(),
								outcome: terminalOutcome,
								hasPublishedEpisode,
								stages: [...stagesByName.values()],
							})
						}
					}
				},
			},
		],
		outbound: [
			{
				async scheduleActivity(activityInput, scheduleNextActivity): ReturnType<typeof scheduleNextActivity> {
					// group scheduled activities by type
					const workflowStage = enterStage(activityInput.activityType)
					try {
						// include product failures returned by a successful activity
						const activityResult = await scheduleNextActivity(activityInput)
						// distinguish a confirmed publication from a completed cleanup or a legacy reply
						if (isEpisodePublication(activityInput.activityType)) {
							hasPublishedEpisode = activityResult === "published"
						}
						terminalOutcome = activityOutcome(activityInput.activityType, activityResult, terminalOutcome)
						return activityResult
					} catch (activityError) {
						// report one observed timeout at the scheduling boundary, outside replay.
						if (activityError instanceof ActivityFailure && activityError.cause instanceof TimeoutFailure) {
							telemetrySink.telemetry.timeout(activityInput.activityType)
						}
						// count failed stages even when the workflow handles the error
						workflowStage.failed++
						terminalOutcome =
							activityInput.activityType === "screenSource" || terminalOutcome === "failed" ? "failed" : "partial"
						throw activityError
					} finally {
						workflowStage.end = Date.now()
					}
				},
				async startTimer(timerInput, startNextTimer): ReturnType<typeof startNextTimer> {
					const workflowStage = enterStage("workflow.wait")
					try {
						return await startNextTimer(timerInput)
					} finally {
						workflowStage.end = Date.now()
					}
				},
				async startChildWorkflowExecution(
					childWorkflowInput,
					startChildWorkflow,
				): ReturnType<typeof startChildWorkflow> {
					// time only dispatch when the child can outlive its parent
					const shouldTimeDispatchOnly = childWorkflowInput.options.parentClosePolicy === ParentClosePolicy.ABANDON
					const workflowStage = enterStage(
						shouldTimeDispatchOnly
							? `start${childWorkflowInput.workflowType[0]?.toUpperCase()}${childWorkflowInput.workflowType.slice(1)}`
							: childWorkflowInput.workflowType,
					)
					try {
						const childExecution = await startChildWorkflow(childWorkflowInput)
						if (shouldTimeDispatchOnly) {
							return childExecution
						}

						// include the execution interval for children the parent awaits
						void childExecution[1].then(
							() => {
								workflowStage.end = Date.now()
							},
							() => {
								workflowStage.end = Date.now()
								workflowStage.failed++
								if (terminalOutcome === "succeeded") {
									terminalOutcome = "partial"
								}
							},
						)
						return childExecution
					} catch (childWorkflowError) {
						// keep a handled failure visible when a backfill continues to the next child
						workflowStage.failed++
						if (terminalOutcome === "succeeded") {
							terminalOutcome = "partial"
						}
						throw childWorkflowError
					} finally {
						workflowStage.end = Date.now()
					}
				},
			},
		],
	}
}

function isEpisodePublication(activityType: string): boolean {
	return activityType === "publishPodcastEpisode" || activityType === "publishInspectionPodcastEpisode"
}

// account for skipped work and recovered failures even when the workflow resolves
function activityOutcome(
	activityType: string,
	activityResult: unknown,
	previousOutcome: WorkflowTimeline["outcome"],
): WorkflowTimeline["outcome"] {
	// preserve an earlier failure and recognize failure handlers
	if (
		previousOutcome === "failed" ||
		activityType === "reportUndeliveredScanEmail" ||
		activityType === "failInspectionActivity" ||
		activityType === "failPodcastEpisode" ||
		activityType === "failTopicPostDiscussionActivity"
	) {
		// mark the product outcome as failed
		return "failed"
	}

	const productOutcome = productVerdict(activityType, activityResult)
	if (productOutcome) {
		return productOutcome
	}

	// retain a partial result after interrupted bookends
	if (activityType === "settleInterruptedBookend" || previousOutcome === "partial") {
		return "partial"
	}

	// mark work skipped when planning leaves nothing to process
	if (
		(activityType === "planPodcastEpisode" && !activityResult) ||
		(activityType === "pinInspectionCommitActivity" && activityResult === "paused") ||
		(activityType === "planTopicScanEmail" && Array.isArray(activityResult) && activityResult.length === 0)
	) {
		return "skipped"
	}

	// carry the earlier stage outcome through unrelated activities
	return previousOutcome
}

function productVerdict(activityType: string, activityResult: unknown): WorkflowTimeline["outcome"] | undefined {
	// omit success events for unchecked Sources and unavailable legacy verdicts
	if (activityType === "screenSource" && activityResult !== "ready") {
		return activityResult === "rejected" ? "failed" : "skipped"
	}
	if (isEpisodePublication(activityType) && activityResult !== "published") {
		return activityResult === "failed" ? "failed" : "skipped"
	}

	// recognize skipped renders for current or missing Topic Videos
	if (
		activityType === "renderTopicPodcastEpisodeVideoActivity" &&
		activityResult &&
		typeof activityResult === "object" &&
		"outcome" in activityResult
	) {
		// carry skipped and failed renders into the workflow outcome
		if (activityResult.outcome === "skipped") {
			return "skipped"
		}
		if (activityResult.outcome === "failed") {
			return "failed"
		}
	}

	return undefined
}
