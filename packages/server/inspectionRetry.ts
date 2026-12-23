import { AsyncLocalStorage } from "node:async_hooks"
import { toJitteredBackoffMs } from "@carlnotes/contracts/time"
import * as Sentry from "@sentry/bun"
import type { InspectionFaultRates } from "./inspectionSettings"
import { runWithRetries } from "./retry"

type InspectionRetryBoundary =
	| keyof InspectionFaultRates
	| "context"
	| "github"
	| "registry"
	| "delivery"
	| "reservation"
	| "media"
type InspectionAttemptContext = {
	durable?: boolean
	settledResultDollars?: number
	deadline: number
	signal?: AbortSignal
	rates: InspectionFaultRates
	random?: () => number
	metrics: Record<string, number>
}
export const inspectionAttempt = new AsyncLocalStorage<InspectionAttemptContext>()
const RETRY_WINDOW_MS = 60_000

/** Simulates a transient failure before dispatch, inside the retry loop. */
export function injectInspectionFailure(boundary: InspectionRetryBoundary): void {
	// apply configured probabilities to scoped operations alone
	const context = inspectionAttempt.getStore()
	if (!context || !(boundary in context.rates)) {
		return
	}
	// inject failures only for an enabled dependency.
	const rate = context.rates[boundary as keyof InspectionFaultRates] ?? 0
	if ((context.random ?? Math.random)() < rate) {
		throw Object.assign(new Error("Transient Inspection dependency failure"), { code: "ECONNRESET" })
	}
}

/** Accumulates one activity's numeric measurements. */
export function countInspectionMetric(name: string, amount = 1): void {
	const metrics = inspectionAttempt.getStore()?.metrics
	if (metrics) {
		metrics[name] = (metrics[name] ?? 0) + amount
	}
}

type DependencyFailure = {
	status?: number
	statusCode?: number
	code?: string
	cause?: unknown
	retryAfter?: number
	name?: string
	message?: string
}

// extract a bounded classification without serializing a provider message
function toDependencyFailure(error: unknown): DependencyFailure {
	let failureCause = error as DependencyFailure | undefined
	// Follow only a bounded number of wrapped causes.
	for (let depth = 0; failureCause && depth < 6; depth++) {
		if (failureCause.status || failureCause.statusCode || failureCause.code || !failureCause.cause) {
			return failureCause
		}
		failureCause = failureCause.cause as DependencyFailure
	}
	return {}
}

/** Recognizes connection loss and transient response statuses at one boundary. */
export function isTransientDependency(error: unknown, boundary: InspectionRetryBoundary): boolean {
	// respect explicit denials before considering transport errors
	const failure = toDependencyFailure(error)
	const status = Number(failure.status ?? failure.statusCode)
	// Retry an explicit model timeout through the same bounded loop as a rate limit.
	if (status >= 400) {
		return (
			(boundary === "model" && status === 408) ||
			status === 429 ||
			(boundary === "storage" ? [500, 502, 503, 504].includes(status) : status >= 500 && status < 600)
		)
	}

	// retry a failed database transaction as a unit
	const code = failure.code ?? ""
	const message = failure.message ?? ""
	if (
		boundary === "postgres" &&
		(/^(08...|57P0[123]|40001|40P01|55P03|57014)$/.test(code) ||
			/connection (terminated|closed|ended|lost)|timeout exceeded when trying to connect|server closed the connection/i.test(
				message,
			))
	) {
		return true
	}
	return (
		/^(ECONNRESET|EPIPE|ENOTFOUND|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ECONNABORTED|ENETUNREACH|ConnectionClosed|SocketError|Timeout)$/.test(
			code,
		) ||
		failure.name === "TimeoutError" ||
		/network error|socket connection|fetch failed|unable to connect/i.test(message)
	)
}

type RetryOperation<Result> = {
	boundary: InspectionRetryBoundary
	operation: string
	run: (signal: AbortSignal) => Promise<Result>
	signal?: AbortSignal
	deadline?: number
	random?: () => number
	// runs before each attempt. the time it takes does not count toward the retry window
	waitForTurn?: (signal?: AbortSignal) => Promise<void>
}

// Bound a blocked query even when the database driver cannot abort the underlying socket.
async function runPostgresAttempt<T>(
	run: (signal: AbortSignal) => Promise<T>,
	deadlineMs: number,
	cancellation?: AbortSignal,
): Promise<T> {
	const controller = new AbortController()
	const timeout = Object.assign(new Error("Inspection database deadline reached"), { code: "ETIMEDOUT" })
	const timer = setTimeout(() => controller.abort(timeout), Math.max(0, deadlineMs - Date.now()))
	const signal = cancellation ? AbortSignal.any([controller.signal, cancellation]) : controller.signal
	// release the caller when the shared deadline or cancellation arrives
	const cancelled = Promise.withResolvers<never>()
	const abort = (): void => cancelled.reject(signal.reason)
	signal.addEventListener("abort", abort, { once: true })
	try {
		signal.throwIfAborted()
		return await Promise.race([run(signal), cancelled.promise])
	} finally {
		// clear the timer and remove the abort listener
		clearTimeout(timer)
		signal.removeEventListener("abort", abort)
	}
}

/** Retries a remote operation inside the caller's remaining time. */
export function retryOperation<Result>({
	boundary,
	operation,
	run,
	signal,
	deadline,
	random,
	waitForTurn,
}: RetryOperation<Result>): Promise<Result> {
	// share the same clock across all attempts
	const context = inspectionAttempt.getStore()
	const callerDeadlineMs = Math.min(deadline ?? Infinity, context?.deadline ?? Infinity)
	let retryDeadlineMs = Math.min(callerDeadlineMs, Date.now() + RETRY_WINDOW_MS)
	const cancellation =
		signal && context?.signal ? AbortSignal.any([signal, context.signal]) : (signal ?? context?.signal)
	return runWithRetries({
		attempts: boundary === "postgres" || boundary === "storage" ? Number.MAX_SAFE_INTEGER : 5,
		signal: cancellation,
		runAttempt: async () => {
			// move the retry window by the length of the wait, and never past the caller's own deadline
			cancellation?.throwIfAborted()
			if (waitForTurn) {
				const waitStartedAtMs = Date.now()
				await waitForTurn(cancellation)
				retryDeadlineMs = Math.min(callerDeadlineMs, retryDeadlineMs + Date.now() - waitStartedAtMs)
			}

			// keep failures inside the retry budget
			if (Date.now() >= retryDeadlineMs) {
				throw Object.assign(new Error("Dependency deadline reached"), { code: "ETIMEDOUT" })
			}
			// bound the database operation itself even when a lock never clears
			injectInspectionFailure(boundary)
			if (boundary === "postgres") {
				return await runPostgresAttempt(run, retryDeadlineMs, cancellation)
			}
			if (boundary !== "storage" && boundary !== "model" && boundary !== "github" && boundary !== "registry") {
				return run(cancellation ?? new AbortController().signal)
			}
			// bound waiting for headers independently of streaming a healthy response
			const deadlineController = new AbortController()
			const timer = setTimeout(() => deadlineController.abort(), Math.max(0, retryDeadlineMs - Date.now()))
			try {
				return await run(
					cancellation ? AbortSignal.any([cancellation, deadlineController.signal]) : deadlineController.signal,
				)
			} finally {
				clearTimeout(timer)
			}
		},
		isRetryable: (error) => isTransientDependency(error, boundary),
		toDelayMs: (error, attempt) => {
			// respect the server's minimum and never restart past the deadline
			const backoffMs = toJitteredBackoffMs({
				firstWaitMs: 250,
				maximumWaitMs: 8000,
				doublingCount: attempt - 1,
				random: random ?? context?.random,
			})
			const retryDelayMs = Math.max(toDependencyFailure(error).retryAfter ?? 0, backoffMs)
			return Date.now() + retryDelayMs < retryDeadlineMs ? retryDelayMs : null
		},
		onRetry: (attempt, error, retryDelayMs) => {
			// restrict logs and breadcrumbs to bounded operational fields
			countInspectionMetric(`${boundary}Retries`)
			if (boundary !== "storage") {
				return
			}
			// keep object identifiers out of retry diagnostics.
			const failure = toDependencyFailure(error)
			const status = Number(failure.status ?? failure.statusCode) || "network"
			const retryDetails = { operation, status, attempt, delay: retryDelayMs }
			console.warn("storage retry", retryDetails)
			Sentry.addBreadcrumb({ category: "storage", level: "warning", message: "storage retry", data: retryDetails })
		},
	})
}

type RemoteReadBoundary = "github" | "registry" | "storage" | "model"

/** Reissues a read at the same URL, releasing transient response bodies first. */
export function retryRemoteRead(
	boundary: RemoteReadBoundary,
	run: (signal: AbortSignal) => Promise<Response>,
	signal?: AbortSignal,
): Promise<Response> {
	return retryOperation({
		boundary,
		operation: "read",
		signal,
		run: async (requestSignal) => {
			const response = await run(requestSignal)
			await throwIfTransientResponse(boundary, response)
			return response
		},
	})
}

/** Throws an error for a response that is worth another request, after releasing the response's body. */
export async function throwIfTransientResponse(boundary: RemoteReadBoundary, response: Response): Promise<void> {
	// preserve permanent responses for the caller's domain classification
	const retryAfterHeader = response.headers.get("Retry-After")
	const isRateLimited =
		response.status === 403 &&
		boundary !== "storage" &&
		(retryAfterHeader !== null || response.headers.get("x-ratelimit-remaining") === "0")
	// retry rate limits without retrying ordinary permission denials.
	const status = isRateLimited ? 429 : response.status
	if (!isTransientDependency({ status }, boundary)) {
		return
	}

	// handle both seconds and an HTTP date
	await response.body?.cancel()
	const retryDelayMs =
		retryAfterHeader === null
			? 0
			: Number.isFinite(Number(retryAfterHeader))
				? Number(retryAfterHeader) * 1000
				: Date.parse(retryAfterHeader) - Date.now()
	throw Object.assign(new Error("Transient remote response"), {
		status,
		retryAfter: Math.max(0, retryDelayMs || 0),
	})
}
