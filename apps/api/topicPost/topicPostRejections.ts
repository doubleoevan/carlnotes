// the responses a Topic Post's write is refused with past its own checks: a write past the day's limit, and a spent
// budget that stopped a paid call the write needs
import { SPENT_BUDGET_LINE } from "@carlnotes/contracts/chat"
import type { Context } from "hono"
import type { AppEnv } from "../currentUser"

/**
 * Returns the response of a Topic Post write past the day's limit.
 */
export function toLimitReachedResponse(context: Context<AppEnv>): Response {
	return context.json({ error: "rate limited" }, 429)
}

/**
 * Returns the response of a Topic Post write that a spent budget stopped, in the words every spent budget shows.
 */
export function toSpentBudgetResponse(context: Context<AppEnv>): Response {
	return context.json({ error: SPENT_BUDGET_LINE }, 429)
}
