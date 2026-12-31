// Runs the file requests of one pass side by side: first the reads of file batches, then the judgments of files. The
// responses join the shared pass one after another, each in its own receipt transaction.
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { loadLastFindingStep } from "@carlnotes/db/inspectionModelCalls"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { toErrorCauses } from "@carlnotes/models/modelCallFailure"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import { hasDeferredInspectionWrite, type InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions, SendFileRequest } from "./inspectionFinderOptions"
import {
	handleTurnFailure,
	isLostResponseError,
	MAX_CONSECUTIVE_PROVIDER_FAILURES,
	toLostResponseWaitMs,
	toTurnFailureKind,
} from "./inspectionPassEnding"
import { inspectionWriteQueue } from "./inspectionSubjectPool"

// The file requests that one Inspection keeps in flight, while it reads files and while it judges them.
export const MAX_PARALLEL_FILE_REQUESTS = 8

export type FileRequests = {
	// Whether the pass has ended or failed, so no new request may start.
	shouldStop: () => Promise<boolean>
	send: SendFileRequest
	// Saves one response and its charge. The callback adds the response to the next checkpoint.
	saveResponse: (
		responseDollars: number,
		addResponse: (nextPass: InspectionFindingPassCheckpoint) => void,
	) => Promise<void>
}
type RunItem<Item> = (item: Item, requests: FileRequests) => Promise<void>
type RequestRunState = {
	options: InspectionFinderOptions
	queueWrite: ReturnType<typeof inspectionWriteQueue>
	// The highest step number given to a request.
	lastStep: number
	// The responses lost since the last one that arrived.
	lostResponseCount: number
	// The ending and the failure that wait for the open requests to settle.
	ending: InspectionFindingPassCheckpoint["ending"]
	failure?: unknown
	// Whether the failure is a checkpoint that could not be saved.
	hasSaveFailed: boolean
}

/**
 * Runs one read or judgment for each item, with a limited number of requests in flight. The first request runs alone.
 * An ending or a failure stops new requests and takes effect once the open ones have settled.
 */
export async function runFileRequests<Item>(
	options: InspectionFinderOptions,
	items: Item[],
	runItem: RunItem<Item>,
): Promise<void> {
	const { pass, pinned } = options
	if (pass.ending || !items.length) {
		return
	}
	// Number the requests after every stored one, including those that a stopped worker never saved.
	const lastStoredStep = pinned ? await loadLastFindingStep(pinned.inspectionId) : 0
	const runState: RequestRunState = {
		options,
		queueWrite: inspectionWriteQueue(),
		lastStep: Math.max(pass.step, lastStoredStep),
		lostResponseCount: 0,
		ending: null,
		hasSaveFailed: false,
	}
	await runItems(runState, items, MAX_PARALLEL_FILE_REQUESTS, runItem)
	// Send the rest one at a time if the authorized limit has no room for another hold beside the open ones.
	if (closedInspectionPass(runState.failure)?.reason === "budget") {
		runState.failure = undefined
		await runItems(runState, items, 1, runItem)
	}
	await endRun(runState)
}

async function runItems<Item>(
	runState: RequestRunState,
	items: Item[],
	maxOpenRequests: number,
	runItem: RunItem<Item>,
): Promise<void> {
	// Let the first response write the prompt cache that the other requests read.
	const firstResponse = Promise.withResolvers<void>()
	// Let the database accept these requests beside each other.
	await withInspectionBatch(() =>
		runWithConcurrency(items, maxOpenRequests, async (item, index) => {
			// Start the first item at once and the others after its first response.
			if (index) {
				await firstResponse.promise
			}
			// Keep a failure until the other open requests have saved their responses.
			try {
				if (!isRunClosing(runState)) {
					await runItem(item, createFileRequests(runState, firstResponse.resolve))
				}
			} catch (error) {
				keepRunFailure(runState, error)
			} finally {
				// Let the others start or stop, even if the first item failed.
				firstResponse.resolve()
			}
		}),
	)
}

// Give one item its own count of provider failures.
function createFileRequests(runState: RequestRunState, onResponseSaved: () => void): FileRequests {
	let failureCount = 0
	return {
		shouldStop: () => shouldStop(runState),
		async send(request): Promise<void> {
			// Check again for an ending that another file met while this one waited.
			if (isRunClosing(runState)) {
				return
			}
			// Give the request a step number of its own.
			try {
				await request(++runState.lastStep)
				failureCount = 0
				runState.lostResponseCount = 0
			} catch (error) {
				// Let the caller send it again until the third failure in a row.
				failureCount++
				const isResponseLost = isLostResponseError(error)
				runState.lostResponseCount += isResponseLost ? 1 : 0
				// Pause at once if as many responses in a row are lost as requests can be open.
				const isProviderDown = runState.lostResponseCount >= MAX_PARALLEL_FILE_REQUESTS
				const canTryAgain =
					failureCount < MAX_CONSECUTIVE_PROVIDER_FAILURES && !isProviderDown && canSendRequestAgain(error)
				if (runState.hasSaveFailed || !canTryAgain) {
					throw error
				}
				// Give a failing gateway time to recover.
				if (isResponseLost) {
					await Bun.sleep(toLostResponseWaitMs(failureCount))
				}
			}
		},
		async saveResponse(responseDollars, addResponse): Promise<void> {
			// Close the run at once, so no file goes on without its saved response.
			try {
				await runState.queueWrite(() => savePassWithResponse(runState, responseDollars, addResponse))
			} catch (error) {
				runState.failure = error
				runState.hasSaveFailed = true
				throw error
			}
			onResponseSaved()
		},
	}
}

// Check whether the provider may answer the same request later without a second charge.
function canSendRequestAgain(error: unknown): boolean {
	const failureKind = toTurnFailureKind(error)
	const isRateLimited =
		failureKind === "refused" &&
		toErrorCauses(error).some((errorCause) => (errorCause as { status?: number }).status === 429)
	return !!inspectionAttempt.getStore()?.durable && (isRateLimited || failureKind === "transient")
}

// Commit one response on top of every response saved before it.
async function savePassWithResponse(
	{ options, lastStep }: RequestRunState,
	responseDollars: number,
	addResponse: (nextPass: InspectionFindingPassCheckpoint) => void,
): Promise<void> {
	const { pass, savePass } = options
	// Add the response to a copy, so a failed save leaves the pass as it was.
	const nextPass = {
		...pass,
		usage: { ...pass.usage },
		step: lastStep,
		spentDollars: pass.spentDollars + responseDollars,
	}
	addResponse(nextPass)
	try {
		await savePass(nextPass, responseDollars)
	} catch (error) {
		// Keep the response only if the store writes its receipt before any later one.
		if (hasDeferredInspectionWrite(nextPass)) {
			Object.assign(pass, nextPass)
		}
		throw error
	}
	Object.assign(pass, nextPass)
}

function isRunClosing({ ending, failure }: RequestRunState): boolean {
	return !!ending || !!failure
}

// Read the live limits on a copy. An ending on the pass itself would close it before the open responses are saved.
async function shouldStop(runState: RequestRunState): Promise<boolean> {
	if (isRunClosing(runState)) {
		return true
	}
	const pass: InspectionFindingPassCheckpoint = { ...runState.options.pass, ending: null }
	// Keep the first ending. A stopping worker throws an error instead.
	try {
		await shouldStopFindingPass({ ...runState.options, pass })
		runState.ending ??= pass.ending
	} catch (error) {
		keepRunFailure(runState, error)
	}
	return isRunClosing(runState)
}

// Rank an unknown bill above every other failure, and a provider outage below them. A failed save stays the failure.
const failureRanks = { unconfirmed: 3, other: 2, closed: 1, refused: 0, transient: 0 }
function keepRunFailure(runState: RequestRunState, error: unknown): void {
	const toFailureRank = (failure: unknown): number =>
		failureRanks[closedInspectionPass(failure) ? "closed" : toTurnFailureKind(failure)]
	if (!runState.failure || (!runState.hasSaveFailed && toFailureRank(error) > toFailureRank(runState.failure))) {
		runState.failure = error
	}
}

// End, pause or fail the pass after its last open request.
async function endRun({ options, lastStep, ending, failure, hasSaveFailed }: RequestRunState): Promise<void> {
	const { pass, inspectionKind, savePass } = options
	pass.step = lastStep
	// Pause for a failure of the provider alone.
	const canPausePass = !!failure && !hasSaveFailed && !closedInspectionPass(failure)
	const failureKind = canPausePass ? toTurnFailureKind(failure) : undefined
	const isProviderOutage = failureKind === "refused" || failureKind === "transient"
	// Let a stop or a limit end the pass even if the provider fails at the same time.
	if (failure && !(isProviderOutage && ending)) {
		if (isProviderOutage) {
			// Count this failure as the last one that a pause needs.
			const outageFailures = failureKind === "transient" ? MAX_CONSECUTIVE_PROVIDER_FAILURES - 1 : 0
			await handleTurnFailure(failure, { ...pass, outageFailures }, INSPECTION_KINDS[inspectionKind].subjects, savePass)
		}
		throw failure
	}
	pass.ending ??= ending
}
