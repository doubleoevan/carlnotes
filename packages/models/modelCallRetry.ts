// Keep model retries inside the caller's time and spending limits.

import { toJitteredBackoffMs } from "@carlnotes/contracts/time"
import {
	countInspectionMetric,
	injectInspectionFailure,
	inspectionAttempt,
	isTransientDependency,
} from "@carlnotes/server/inspectionRetry"
import { runWithRetries } from "@carlnotes/server/retry"
import { APICallError, NoObjectGeneratedError } from "ai"
import { isBudgetRejection, isOutOfCreditResponse, toErrorCauses, toModelCallFailure } from "./modelCallFailure"

// how many attempts one call makes, the longest single wait, and the longest total wait across the call
const MODEL_CALL_ATTEMPTS = 5
const MAX_MODEL_CALL_WAIT_MS = 30_000
const MAX_MODEL_CALL_TOTAL_WAIT_MS = 60_000

// how long a call may have run before it starts no new attempt. a timed-out premium attempt runs past it
const MAX_MODEL_CALL_ELAPSED_MS = 3 * 60 * 1000

// the first backoff wait if the response names none. each later wait doubles, up to the longest single wait
const MODEL_CALL_BACKOFF_MS = 4000

// the most jitter a wait that a response named gets on top, as a share of that wait. calls that one rate limit
// failed together then try again spread apart
const RETRY_AFTER_JITTER_SHARE = 0.2

// the response headers that name a wait, in the order they are read. LiteLLM forwards a provider's own header
// unchanged or under the llm_provider- prefix
const RETRY_AFTER_HEADERS = [
	{ headerName: "retry-after-ms", unitMs: 1 },
	{ headerName: "retry-after", unitMs: 1000 },
	{ headerName: "llm_provider-retry-after-ms", unitMs: 1 },
	{ headerName: "llm_provider-retry-after", unitMs: 1000 },
] as const

// allow one or more missing fields to trigger the caller's retry policy
export class IncompleteModelOutputError extends Error {}

// the model calls the runner covers, as each names itself in its retry log line
type ModelCallLabel =
	| "scoringCheap"
	| "scoringPremium"
	| "embedding"
	| "scan-report"
	| "topicMemories"
	// an inspection's calls
	| "inspectionFindings"
	| "inspectionArchitecture"
	| "inspectionRecheck"
	| "dashboardAiSummary"

// one call's attempt, the moment after which no wait may end, the label it logs, whether it reviews private text,
// and the signal that ends the call's waits and attempts once its caller is cancelled
type RunModelCallOptions<Result> = {
	runAttempt: (attempt: number) => Promise<Result>
	attempts?: number
	waitDeadlineAt: number | null
	label: ModelCallLabel
	isPrivate?: boolean
	signal?: AbortSignal
}

// a wait a response named, and the header that named it
type RetryAfter = { headerName: string; delayMs: number }

/**
 * Runs a model call, waiting and trying again after a failure that another attempt can fix, and returns its result.
 */
export async function runModelCall<Result>({
	runAttempt,
	attempts = MODEL_CALL_ATTEMPTS,
	waitDeadlineAt,
	label,
	isPrivate = false,
	signal,
}: RunModelCallOptions<Result>): Promise<Result> {
	// the moment the call started and the waits it has spent, which bound every later wait
	const startedAt = Date.now()
	let waitedMs = 0

	// ponytail: each call waits on its own. a token bucket per model alias, shared in Redis, would lower the
	// replicas' request rate together if the retry log shows waits outlasting the total wait often
	return runWithRetries({
		attempts,
		runAttempt,
		signal,
		isRetryable: isRetryableModelCallError,
		// each wait counts toward the call's total wait
		toDelayMs: (error, attempt) => {
			const delayMs = toModelCallDelayMs({ error, attempt, startedAt, waitedMs, waitDeadlineAt })
			waitedMs += delayMs ?? 0
			return delayMs
		},
		onRetry: (attempt, error, delayMs) => logModelCallRetry({ label, isPrivate, attempt, error, delayMs }),
	})
}

/**
 * Returns whether a failed model call is worth another attempt: a rate limit, a 408, a 5xx, an incomplete result, a timeout, or a dropped
 * connection, and never a spent budget, another rejection, or a model output that fails its schema.
 */
export function isRetryableModelCallError(error: unknown): boolean {
	// a spent budget and an output that fails its schema end the call
	if (isBudgetRejection(error) || NoObjectGeneratedError.isInstance(error)) {
		return false
	}

	// a response's status decides
	const apiCallError = findApiCallError(error)
	if (apiCallError) {
		return isRetryableApiCallError(apiCallError)
	}

	// retry an empty result or an interrupted request
	return (
		error instanceof IncompleteModelOutputError ||
		(error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
	)
}

// whether a call error is worth another attempt. one with no error status is a connection the SDK already judged,
// such as a body that dropped after a 200
function isRetryableApiCallError(apiCallError: APICallError): boolean {
	if (apiCallError.statusCode === undefined || apiCallError.statusCode < 400) {
		return apiCallError.isRetryable
	}

	// a 408 is a proxy timeout. otherwise a rate limit or a 5xx is worth another attempt
	if (apiCallError.statusCode === 408) {
		return true
	}
	return toModelCallFailure(apiCallError.statusCode, apiCallError.responseBody ?? "").outcome === "retryable"
}

/**
 * Returns the backoff wait before the attempt after the given one: doubling from the first wait up to the longest
 * single wait, scaled by a random 50 to 100 percent.
 */
export function toModelCallBackoffMs(attempt: number, random: () => number = Math.random): number {
	return toJitteredBackoffMs({
		firstWaitMs: MODEL_CALL_BACKOFF_MS,
		doublingCount: attempt - 1,
		maximumWaitMs: MAX_MODEL_CALL_WAIT_MS,
		random,
	})
}

/**
 * Returns the wait before the next attempt for a wait a response named: that wait plus a random 0 to 20 percent,
 * never past the longest single wait.
 */
export function toRetryAfterWaitMs(retryAfterMs: number, random: () => number = Math.random): number {
	return Math.min(Math.round(retryAfterMs * (1 + random() * RETRY_AFTER_JITTER_SHARE)), MAX_MODEL_CALL_WAIT_MS)
}

// the failure, the attempt that failed, when the call started, what it has waited, and the review's wait deadline
type ToModelCallDelayMsOptions = {
	error: unknown
	attempt: number
	startedAt: number
	waitedMs: number
	waitDeadlineAt: number | null
}

// the wait before the next attempt, or null if that wait passes a limit and the call should fail now
function toModelCallDelayMs({
	error,
	attempt,
	startedAt,
	waitedMs,
	waitDeadlineAt,
}: ToModelCallDelayMsOptions): number | null {
	// a response that asks for more than the single wait limit fails the call now
	const retryAfterMs = readRetryAfter(error)?.delayMs
	if (retryAfterMs !== undefined && retryAfterMs > MAX_MODEL_CALL_WAIT_MS) {
		return null
	}

	// the response's own wait with jitter on top, else the backoff. a wait past the call's total wait fails the call now
	const delayMs = retryAfterMs === undefined ? toModelCallBackoffMs(attempt) : toRetryAfterWaitMs(retryAfterMs)
	if (waitedMs + delayMs > MAX_MODEL_CALL_TOTAL_WAIT_MS) {
		return null
	}

	// an attempt that would start past the elapsed limit or the review's wait deadline is not started
	const nextAttemptAt = Date.now() + delayMs
	const isPastElapsedLimit = nextAttemptAt - startedAt > MAX_MODEL_CALL_ELAPSED_MS
	const isPastWaitDeadline = waitDeadlineAt !== null && nextAttemptAt > waitDeadlineAt
	return isPastElapsedLimit || isPastWaitDeadline ? null : delayMs
}

// the wait the failed response's headers name, from the first header that holds a readable wait, or null
function readRetryAfter(error: unknown): RetryAfter | null {
	// read the headers of the call error, wherever the chain holds it
	const responseHeaders = findApiCallError(error)?.responseHeaders
	if (!responseHeaders) {
		return null
	}

	return readRetryAfterHeaders((name) => responseHeaders[name])
}

function readRetryAfterHeaders(getHeader: (name: string) => string | null | undefined): RetryAfter | null {
	// Read the first recognized header as a number in its own unit or an HTTP date.
	for (const { headerName, unitMs } of RETRY_AFTER_HEADERS) {
		const headerValue = getHeader(headerName)
		const delayMs = headerValue ? toRetryAfterDelayMs(headerValue, unitMs) : null
		if (delayMs !== null) {
			return { headerName, delayMs }
		}
	}

	// no header names a wait
	return null
}

// one header's wait in milliseconds, at least zero, or null if the value is neither a number nor a date
function toRetryAfterDelayMs(headerValue: string, unitMs: number): number | null {
	// a number counts in the header's own unit
	const headerNumber = Number(headerValue)
	if (Number.isFinite(headerNumber)) {
		return Math.max(0, Math.round(headerNumber * unitMs))
	}

	// a seconds header may name an http date instead
	const retryAt = Date.parse(headerValue)
	if (unitMs === 1 || Number.isNaN(retryAt)) {
		return null
	}
	return Math.max(0, retryAt - Date.now())
}

// the AI SDK's call error, wherever the error chain holds it
function findApiCallError(error: unknown): APICallError | undefined {
	return toErrorCauses(error).find((errorCause): errorCause is APICallError => APICallError.isInstance(errorCause))
}

// the call's label, whether it reviews private text, the attempt that failed, its failure, and the wait before the next
type LogModelCallRetryOptions = {
	label: ModelCallLabel
	isPrivate: boolean
	attempt: number
	error: unknown
	delayMs: number
}

// log one retry with its label, attempt, and wait. a public call adds its status and the header that named the wait
function logModelCallRetry({ label, isPrivate, attempt, error, delayMs }: LogModelCallRetryOptions): void {
	// a private call logs its label and numbers alone
	if (isPrivate) {
		console.warn(`model call ${label} attempt ${attempt} failed, trying again in ${delayMs} ms`)
		return
	}

	// a public call names the status and where the wait came from
	const statusCode = findApiCallError(error)?.statusCode ?? "none"
	const retryAfterHeader = readRetryAfter(error)?.headerName ?? "backoff"
	console.warn(
		`model call ${label} attempt ${attempt} failed with status ${statusCode}, trying again in ${delayMs} ms from ${retryAfterHeader}`,
	)
}

/** Check the same cutoff before reserving a request and immediately before sending it. */
export function checkInspectionDispatchDeadline(deadlineMs: number, signal?: AbortSignal | null): void {
	signal?.throwIfAborted()
	inspectionAttempt.getStore()?.signal?.throwIfAborted()
	if (Date.now() >= deadlineMs) {
		throw new Error("Dependency deadline reached")
	}
}

/** Keep Inspection dispatch retries below the SDK so every provider attempt has its own receipt. */
export function retryInspectionModelCall(
	run: (deadlineMs: number) => Promise<Response>,
	signal?: AbortSignal,
): Promise<Response> {
	// use the same wall-clock and backoff bounds as other model calls.
	const scope = inspectionAttempt.getStore()
	if (!scope) {
		return run(Infinity)
	}
	const retryDeadlineMs = Math.min(scope.deadline, Date.now() + MAX_MODEL_CALL_ELAPSED_MS)
	let totalRetryWaitMs = 0
	return runWithRetries({
		attempts: MODEL_CALL_ATTEMPTS,
		signal: signal ?? scope.signal,
		runAttempt: async () => {
			// inject only before dispatch. A lost acknowledgement cannot be assumed free.
			checkInspectionDispatchDeadline(retryDeadlineMs, signal)
			injectInspectionFailure("model")
			const response = await run(retryDeadlineMs)
			// treat a refused key, model or account as a refusal that costs nothing
			const isRouteRejected =
				scope.durable &&
				([401, 402, 403, 404, 429].includes(response.status) || (await isOutOfCreditResponse(response)))
			if (isRouteRejected) {
				const retryAfter = readRetryAfterHeaders((name) => response.headers.get(name))?.delayMs ?? 0
				await response.body?.cancel()
				throw Object.assign(new Error("Inspection route rejected"), {
					freeRejection: true,
					status: response.status,
					retryAfter,
				})
			}
			if (response.ok || !isTransientDependency({ status: response.status }, "model")) {
				return response
			}

			// Respect the proxy's rejection and rate limit.
			const body = await response.clone().text()
			if (toModelCallFailure(response.status, body).outcome === "budget-spent") {
				return response
			}
			// honor the route’s minimum wait before another attempt.
			const retryAfterMs = readRetryAfterHeaders((name) => response.headers.get(name))?.delayMs ?? 0
			await response.body?.cancel()
			throw Object.assign(new Error("Inspection model unavailable"), {
				status: response.status,
				retryAfter: retryAfterMs,
			})
		},
		isRetryable: (error) =>
			Boolean((error as { freeRejection?: boolean })?.freeRejection) || isTransientDependency(error, "model"),
		toDelayMs: (error, retryAttemptNumber) => {
			// Never exceed the provider or activity deadline.
			const backoffMs = toJitteredBackoffMs({
				firstWaitMs: MODEL_CALL_BACKOFF_MS,
				doublingCount: retryAttemptNumber - 1,
				maximumWaitMs: MAX_MODEL_CALL_WAIT_MS,
			})
			const retryDelayMs = Math.max((error as { retryAfter?: number }).retryAfter || 0, backoffMs)
			totalRetryWaitMs += retryDelayMs
			return retryDelayMs > MAX_MODEL_CALL_WAIT_MS ||
				totalRetryWaitMs > MAX_MODEL_CALL_TOTAL_WAIT_MS ||
				Date.now() + retryDelayMs >= retryDeadlineMs
				? null
				: retryDelayMs
		},
		onRetry: () => countInspectionMetric("modelRetries"),
	})
}
