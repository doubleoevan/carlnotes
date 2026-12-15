import { isBudgetRejection } from "./models"

/**
 * Removes provider details from a rejected call before it reaches a worker or a route.
 */
export function throwPrivateModelError(error: unknown): never {
	throw toPrivateModelError(error)
}

/**
 * Keeps only the proxy fields the budget gate needs.
 */
export function toPrivateBudgetError(error: unknown): Error | null {
	if (!isBudgetRejection(error)) {
		return null
	}
	return Object.assign(new Error("Model budget has been exceeded"), {
		statusCode: 429,
		responseBody: "budget_exceeded",
	})
}

/**
 * Keeps provider input out of chat and worker diagnostics.
 */
export function toPrivateModelError(error: unknown): Error {
	return toPrivateBudgetError(error) ?? new Error("Private model request failed")
}
