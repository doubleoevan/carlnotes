// the ways a model call through the proxy fails, and how a failure is sorted into one

import { isRetryableHttpStatus } from "@carlnotes/server/publicFetch"

// how a model call through the proxy fails
export type ModelCallFailure =
	// a failure that a retry can fix. a rate limit, a 5xx, a response with no result, a timeout, or a network failure
	| { outcome: "retryable"; httpStatus: number | null; reason: string }
	// the key's budget is spent, and no retry this month can fix a spent budget
	| { outcome: "budget-spent"; reason: string }
	// any other rejection
	| { outcome: "rejected"; httpStatus: number | null; reason: string }

/**
 * Sorts a failed model call into a spent key budget, a failure that another attempt can fix, or a rejection.
 */
export function toModelCallFailure(httpStatus: number, errorBody: string): ModelCallFailure {
	// use the body only to classify budget failures. a provider can echo request content
	if (isBudgetExhaustedBody(errorBody)) {
		return { outcome: "budget-spent", reason: "the model key's budget has been spent" }
	}

	// a rate limit and an overloaded or failing server are worth another attempt
	const reason = `the model proxy returned HTTP ${httpStatus}`
	if (isRetryableHttpStatus(httpStatus)) {
		return { outcome: "retryable", httpStatus, reason }
	}
	return { outcome: "rejected", httpStatus, reason }
}

/**
 * Returns whether a proxy response body names a spent key budget.
 */
function isBudgetExhaustedBody(errorBody: string): boolean {
	return errorBody.includes("budget_exceeded") || errorBody.includes("Budget has been exceeded")
}

/**
 * Returns whether Anthropic refused a request because the account has no credit left or reached its spending limit. Both
 * responses have the status of a malformed request.
 */
export async function isOutOfCreditResponse(response: Response): Promise<boolean> {
	if (response.status !== 400) {
		return false
	}
	const errorBody = await response.clone().text()
	return /Your credit balance is too low|You have reached your specified API usage limits/.test(errorBody)
}

/**
 * Sorts a thrown fetch error, a timeout or a network failure, into a failure that another attempt can fix.
 */
export function toRetryableModelCallFailure(error: unknown): ModelCallFailure {
	const reason =
		error instanceof Error && error.name === "TimeoutError" ? "the model request timed out" : "the model request failed"
	return { outcome: "retryable", httpStatus: null, reason }
}

/**
 * Returns whether the proxy rejected this call because the caller's key has spent its budget.
 */
export function isBudgetRejection(error: unknown): boolean {
	// read the whole error chain. the AI SDK wraps the proxy's response, and a retry wrapper may wrap the AI SDK's
	// error again
	for (const errorCause of toErrorCauses(error)) {
		const { statusCode, responseBody } = errorCause as { statusCode?: unknown; responseBody?: unknown }
		if (statusCode !== 429 && statusCode !== 422) {
			continue
		}
		// LiteLLM uses both statuses for budget exhaustion. the body distinguishes other proxy errors
		if (typeof responseBody === "string" && isBudgetExhaustedBody(responseBody)) {
			return true
		}
	}
	return false
}

/**
 * Returns the error itself, whatever it wraps, and whatever a retry collected.
 */
export function toErrorCauses(error: unknown, seenErrors = new Set<unknown>()): unknown[] {
	if (typeof error !== "object" || error === null || seenErrors.has(error)) {
		return []
	}
	seenErrors.add(error)
	// the error cause follows cause and fans out through an AggregateError's list
	const { cause, errors } = error as { cause?: unknown; errors?: unknown }
	const nestedErrors = Array.isArray(errors) ? errors : []
	return [
		error,
		...toErrorCauses(cause, seenErrors),
		...nestedErrors.flatMap((nestedError) => toErrorCauses(nestedError, seenErrors)),
	]
}
