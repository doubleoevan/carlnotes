// the recap above an updates list: one model call per user per UTC day, and per Topic for a scoped list

import { toUtcDay, withTimeLimit } from "@carlnotes/contracts/time"
import type { UpdatesFinding } from "@carlnotes/contracts/updates"
import { loadOrProvisionUserLiteLLMKey, loadUserOrPublicLiteLLMKey } from "@carlnotes/models/litellm"
import { isBudgetRejection } from "@carlnotes/models/models"
import { reserveUserSpend } from "@carlnotes/models/spendReservations"
import { MAX_UPDATES_RECAP_DOLLARS, writeUpdatesRecap } from "@carlnotes/pipeline/updatesRecap"
import { reportError } from "@carlnotes/server/monitoring"
import { loadCachedRecap, RECAP_BUDGET_DENIED, type RecapFinding } from "./recapCache"

// how long a list waits for its recap. the consumptions are saved by then, so a slow model call never holds the list
const RECAP_WAIT_MS = 5_000

type LoadUpdatesRecapOptions = {
	userId: string
	topicId: string | null
	loadUpdatesFindings: () => Promise<UpdatesFinding[]>
	readPreviousFindings?: (findingIds: string[]) => Promise<RecapFinding[]>
}

/**
 * Shares today's recap with lists and returns dated text only to an authorized Home reader.
 */
export function loadUpdatesRecap({
	userId,
	topicId,
	loadUpdatesFindings,
	readPreviousFindings,
}: LoadUpdatesRecapOptions): Promise<string | null> {
	const recapWrite = loadCachedRecap({
		key: toUpdatesRecapKey(userId, topicId),
		historyKey: topicId === null ? `previous-home-recap:${userId}` : undefined,
		readSources: readPreviousFindings
			? async ({ findingIds }) => (findingIds?.length ? readPreviousFindings(findingIds) : undefined)
			: undefined,
		load: async () => {
			// skip generation when the reader has caught up.
			const sources = await loadUpdatesFindings()
			if (!sources.length) {
				return null
			}
			const text = await writeRecapWithinBudget(userId, {
				topicNames: sources.map((finding) => finding.topicName),
				subjectTitles: sources.flatMap((finding) => finding.title ?? []),
			})
			return { text, sources }
		},
	})
	return withTimeLimit({
		work: recapWrite,
		timeLimitMs: RECAP_WAIT_MS,
		toError: () => new Error("the updates recap outlasted its wait"),
	}).catch(() => null)
}

// the key of a user's recap for today, across their Topics or for one Topic
function toUpdatesRecapKey(userId: string, topicId: string | null): string {
	return `updates-recap:${toUtcDay(new Date())}:${userId}:${topicId ?? "all-topics"}`
}

/**
 * Distinguishes a budget denial from other failures so only a denial can reuse earlier text.
 */
export async function writeRecapWithinBudget(
	userId: string | null,
	subjects: { topicNames: string[]; subjectTitles: string[] },
): Promise<string | null> {
	try {
		// visitors share the budgeted public key. A missing key leaves the list available.
		if (!userId) {
			const litellmApiKey = await loadUserOrPublicLiteLLMKey(null)
			return litellmApiKey ? await writeUpdatesRecap({ ...subjects, litellmApiKey }) : null
		}

		// a signed-in reader pays for a fresh note with their own reservation.
		const reservation = await reserveUserSpend({ userId, kind: "updatesRecap", maxDollars: MAX_UPDATES_RECAP_DOLLARS })
		if (reservation === "rejected") {
			return RECAP_BUDGET_DENIED
		}
		// write the recap while holding the reservation
		try {
			return await writeUpdatesRecap({ ...subjects, litellmApiKey: await loadOrProvisionUserLiteLLMKey(userId) })
		} finally {
			// release capacity even if writing fails
			await reservation.release()
		}
	} catch (error) {
		// handle a budget denial from the model service after a successful reservation.
		if (isBudgetRejection(error)) {
			return RECAP_BUDGET_DENIED
		}
		reportError(error, "updates", { userId: userId ?? "visitor" })
		return null
	}
}
