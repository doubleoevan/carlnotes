import { trackBotEvent } from "@carlnotes/server/analytics"
// read the receipts of an event's accepted pushes once the push service has tried to deliver them. a phone the
// service no longer knows is retired, and any other receipt error is reported by its code, never with its token

import { db } from "@carlnotes/db"
import { pushDevices, pushNotificationSends } from "@carlnotes/db/schema/pushDevices"
import { type ExpoPushReceipt, readPushReceipts } from "@carlnotes/server/expoPush"
import { reportError } from "@carlnotes/server/monitoring"
import { and, gt, inArray, isNull } from "drizzle-orm"
import { DEVICE_NOT_REGISTERED_ERROR_CODE, type PushEvent, toPushEventFilter, toPushEventId } from "./pushDelivery"

// the code recorded for a push whose receipt the service no longer has or never wrote
const RECEIPT_MISSING_ERROR_CODE = "receipt-missing"

// what a receipt check found: receipts that were ok, receipts with an error, and phones retired
export type PushReceiptCheck = { okCount: number; errorCount: number; retiredCount: number }

const RECEIPT_BATCH_SIZE = 300

/**
 * Reads the receipts of the event's accepted pushes that have none yet, records them with one write per outcome,
 * retires each phone that the service says is not registered, and reports any other error code once.
 */
export async function checkPushReceipts(pushEvent: PushEvent): Promise<PushReceiptCheck> {
	const pushReceiptCheck: PushReceiptCheck = { okCount: 0, errorCount: 0, retiredCount: 0 }
	const errors = new Map<string, number>()
	try {
		let after: string | undefined
		// Settle one page before asking the provider about any later tickets.
		while (true) {
			const pending = await loadPendingSends(pushEvent, after)
			if (!pending.length) {
				break
			}
			// Keep the cursor independent of receipt status changes.
			await settleReceiptPage(pending, pushReceiptCheck, errors)
			if (pending.length < RECEIPT_BATCH_SIZE) {
				break
			}
			after = pending.at(-1)?.id
		}
	} finally {
		// Include settled pages even if a later provider request failed.
		reportSettledReceipts(pushEvent, pushReceiptCheck, errors)
	}
	return pushReceiptCheck
}

// Report totals once for this event, preserving the no-work case.
function reportSettledReceipts(
	pushEvent: PushEvent,
	pushReceiptCheck: PushReceiptCheck,
	errors: Map<string, number>,
): void {
	if (!pushReceiptCheck.okCount && !pushReceiptCheck.errorCount) {
		return
	}
	// Emit one count for each error code.
	for (const [receiptError, count] of errors) {
		trackBotEvent("push_delivery_failed", "worker", {
			kind: pushEvent.kind,
			entryPoint: "worker",
			reason: failureKind(receiptError),
			count,
		})
		// Retired phones need no separate alert.
		if (receiptError !== DEVICE_NOT_REGISTERED_ERROR_CODE) {
			reportReceiptError(pushEvent, receiptError)
		}
	}

	trackBotEvent("push_receipt_checked", "worker", { ...pushReceiptCheck, kind: pushEvent.kind, entryPoint: "worker" })
}

// Seek pending records in send ID order.
function loadPendingSends(pushEvent: PushEvent, after?: string) {
	return (
		db
			.select({
				id: pushNotificationSends.id,
				ticketId: pushNotificationSends.ticketId,
				pushDeviceId: pushNotificationSends.pushDeviceId,
			})
			.from(pushNotificationSends)
			// Exclude sends already settled by an earlier attempt.
			.where(
				and(
					toPushEventFilter(pushEvent),
					isNull(pushNotificationSends.receiptStatus),
					after ? gt(pushNotificationSends.id, after) : undefined,
				),
			)
			.orderBy(pushNotificationSends.id)
			.limit(RECEIPT_BATCH_SIZE)
	)
}

async function settleReceiptPage(
	pendingSendRows: Awaited<ReturnType<typeof loadPendingSends>>,
	pushReceiptCheck: PushReceiptCheck,
	errors: Map<string, number>,
): Promise<void> {
	// each send's receipt error, null for an ok receipt, with the send ids grouped by it
	const pushReceipts = await readPushReceipts(pendingSendRows.map((pendingSendRow) => pendingSendRow.ticketId))
	const sendIdsByReceiptError = new Map<string | null, string[]>()
	const unregisteredPushDeviceIds: string[] = []
	for (const pendingSendRow of pendingSendRows) {
		// the send joins its outcome's group, and an unregistered phone is set aside to retire
		const receiptError = toReceiptError(pushReceipts.get(pendingSendRow.ticketId))
		const ids = sendIdsByReceiptError.get(receiptError) ?? []
		ids.push(pendingSendRow.id)
		sendIdsByReceiptError.set(receiptError, ids)
		// Retire only devices still attached to this record.
		if (receiptError === DEVICE_NOT_REGISTERED_ERROR_CODE && pendingSendRow.pushDeviceId) {
			unregisteredPushDeviceIds.push(pendingSendRow.pushDeviceId)
		}
	}

	// Write each receipt outcome once per page.
	for (const [receiptError, sendIds] of sendIdsByReceiptError) {
		await db
			.update(pushNotificationSends)
			.set({ receiptStatus: receiptError ? "error" : "ok", receiptError, receiptCheckedAt: new Date() })
			.where(inArray(pushNotificationSends.id, sendIds))

		// count an ok outcome
		if (!receiptError) {
			pushReceiptCheck.okCount += sendIds.length
			continue
		}

		// Accumulate counts across pages for the event report.
		pushReceiptCheck.errorCount += sendIds.length
		errors.set(receiptError, (errors.get(receiptError) ?? 0) + sendIds.length)
	}
	// retire every phone the service no longer knows
	if (unregisteredPushDeviceIds.length > 0) {
		await db.delete(pushDevices).where(inArray(pushDevices.id, unregisteredPushDeviceIds))
		pushReceiptCheck.retiredCount += unregisteredPushDeviceIds.length
	}
}

// a receipt's error code, or null for an ok receipt. a missing receipt is an error of its own
function toReceiptError(pushReceipt: ExpoPushReceipt | undefined): string | null {
	if (!pushReceipt) {
		return RECEIPT_MISSING_ERROR_CODE
	}
	return pushReceipt.status === "ok" ? null : (pushReceipt.details?.error ?? "unknown")
}

// report a receipt error with its event and code
function reportReceiptError(pushEvent: PushEvent, receiptError: string): void {
	reportError(new Error("a push receipt reported an error"), "push", {
		kind: pushEvent.kind,
		eventId: toPushEventId(pushEvent),
		receiptError,
	})
}

function failureKind(receiptErrorCode: string): string {
	return receiptErrorCode === DEVICE_NOT_REGISTERED_ERROR_CODE ? "retired" : "receipt"
}
