// the two limits on calls to Resend, each a Redis slot that every api and worker process shares. account emails have a
// limit of their own, and every other outbound and inbound call shares the other
import type { TakeRateLimitSlotOptions } from "./redisRateLimits"
import { waitForRateLimitSlot } from "./waitForRateLimitSlot"

// the shared limit's slot, which one call holds for 200 milliseconds, so its calls leave five a second
const RESEND_SLOT: TakeRateLimitSlotOptions = { key: "rate-limit:resend-calls", slotMs: 200 }

// the account emails' slot, which one call holds for 250 milliseconds, so account emails leave four a second. the two
// limits together allow nine calls a second, one under Resend's limit of ten a second for a team
const ACCOUNT_EMAIL_SLOT: TakeRateLimitSlotOptions = { key: "rate-limit:resend-account-emails", slotMs: 250 }

// how long a call waits for a slot before it goes out without one
const RESEND_SLOT_WAIT_LIMIT_MS = 10_000

/**
 * Waits for a slot of the limit that every call to Resend but an account email shares.
 */
export async function waitForResendSlot(): Promise<void> {
	await waitForRateLimitSlot({ ...RESEND_SLOT, waitLimitMs: RESEND_SLOT_WAIT_LIMIT_MS })
}

/**
 * Waits for a slot of the account emails' own limit, so an account email never waits behind a bulk send.
 */
export async function waitForAccountEmailSlot(): Promise<void> {
	await waitForRateLimitSlot({ ...ACCOUNT_EMAIL_SLOT, waitLimitMs: RESEND_SLOT_WAIT_LIMIT_MS })
}
