import { WEB_BILLING_PROVIDER } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import { scans } from "@carlnotes/db/schema/scans"
import { webBillingClient } from "@carlnotes/server/webBillingClient"
import { and, eq, isNull, ne, sql } from "drizzle-orm"

// Leave an hour of margin inside the meter's 24-hour identifier window.
const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000

/** Report one authorized overage. Let the closing activity retry an unacknowledged request. */
export async function reportManualScanOverage(scanId: string): Promise<void> {
	// A stop restores the daily quota. A retry after a recorded acknowledgement does nothing.
	const eligible = and(
		eq(scans.id, scanId),
		eq(scans.isManual, true),
		eq(scans.isManualOverage, true),
		ne(scans.status, "running"),
		isNull(scans.stoppedAt),
		isNull(scans.overageReportedAt),
	)
	// Keep the original start of the retry window.
	const [scan] = await db
		.update(scans)
		.set({ overageAttemptedAt: sql`coalesce(${scans.overageAttemptedAt},now())` })
		.where(eligible)
		.returning({ ownerId: scans.ownerId, attemptedAt: scans.overageAttemptedAt })
	if (!scan?.attemptedAt) {
		return
	}

	// Do not repeat an ambiguous charge after the provider's deduplication window.
	if (Date.now() - scan.attemptedAt.getTime() >= RETRY_WINDOW_MS) {
		throw new Error("Manual Scan overage needs reconciliation")
	}
	// Bill only a web subscription that still belongs to this account.
	const [subscription] = await db
		.select({ customerId: billingSubscriptions.providerCustomerId })
		.from(billingSubscriptions)
		.where(and(eq(billingSubscriptions.userId, scan.ownerId), eq(billingSubscriptions.provider, WEB_BILLING_PROVIDER)))
	if (!subscription) {
		return
	}

	// Reuse the same event and request identifier if a worker exits after sending the event.
	const identifier = `manual-scan-${scanId}`
	await webBillingClient().billing.meterEvents.create(
		{
			event_name: Bun.env.STRIPE_MANUAL_SCAN_OVERAGE_EVENT ?? "manual_scan_overage",
			identifier,
			payload: { stripe_customer_id: subscription.customerId, value: "1" },
		},
		{ idempotencyKey: identifier, timeout: 30000, maxNetworkRetries: 0 },
	)
	// Record successful delivery before acknowledging the activity.
	await db.update(scans).set({ overageReportedAt: new Date() }).where(eligible)
}
