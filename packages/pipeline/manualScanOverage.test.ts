import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as billing from "@carlnotes/server/webBillingClient"
import { reportManualScanOverage } from "./manualScanOverage"

afterEach(() => {
	// Release the stubbed provider and database.
	mock.restore()
	restoreConnectionPool()
})

test("a lost meter response retries the same unit and records the acknowledgement once", async () => {
	// Leave the first delivery unconfirmed.
	let acknowledged = false
	const attemptedAt = new Date()
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes("returning")) {
			return acknowledged ? [] : [["owner", attemptedAt]]
		}
		// Supply a web subscriber until the acknowledgement write.
		if (text.includes('from "billing_subscriptions"')) {
			return [["customer"]]
		}
		acknowledged = true
		return []
	})
	// Let the second attempt reach the same provider event.
	const create = mock(async () => ({})).mockRejectedValueOnce(new Error("lost response"))
	spyOn(billing, "webBillingClient").mockReturnValue({ billing: { meterEvents: { create } } } as never)
	await expect(reportManualScanOverage("scan-1")).rejects.toThrow("lost response")
	expect(acknowledged).toBe(false)
	await reportManualScanOverage("scan-1")
	await reportManualScanOverage("scan-1")

	// Verify the stable identifier, account and recorded stop guard.
	expect(acknowledged).toBe(true)
	expect(create).toHaveBeenCalledTimes(2)
	expect(create.mock.calls[0]).toEqual(create.mock.calls[1])
	// Match both identifiers to the same Scan.
	expect(create).toHaveBeenCalledWith(
		expect.objectContaining({
			identifier: "manual-scan-scan-1",
			payload: { stripe_customer_id: "customer", value: "1" },
		}),
		expect.objectContaining({ idempotencyKey: "manual-scan-scan-1" }),
	)
	// Exclude stopped and already reported Scans at the database.
	expect(queries[0]?.text).toContain('"stopped_at" is null')
	expect(queries[0]?.text).toContain('"overage_reported_at" is null')
})

test("a stale attempt needs reconciliation before another delivery", async () => {
	// Refuse to resend after the provider can forget the event.
	stubConnectionPool(() => [["owner", new Date(0)]])
	const provider = spyOn(billing, "webBillingClient")
	await expect(reportManualScanOverage("scan-1")).rejects.toThrow("reconciliation")
	expect(provider).not.toHaveBeenCalled()
})
