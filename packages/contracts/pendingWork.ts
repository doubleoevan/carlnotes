// the pending responses of slow work: the header a client that polls sends, and the 202 body a request that stops
// waiting returns

/**
 * The header of a request whose client polls. A request without the header waits until the work ends.
 */
export const PENDING_WAIT_HEADER = "X-Pending-Wait"

// a poll returns 202 while the work runs. the client's last request returns the work's fallback instead
export type PendingWait = "poll" | "final"

// the 202 body of a request that returned before its work ended
export type PendingResponse = { status: "pending" }

/**
 * Returns how a request waits from its header, or undefined for a client that does not poll.
 */
export function toPendingWait(headerValue: string | undefined): PendingWait | undefined {
	return headerValue === "poll" || headerValue === "final" ? headerValue : undefined
}
