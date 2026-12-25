// the response of a request that returns while its work goes on
import type { PendingResponse } from "@carlnotes/contracts/pendingWork"
import type { Context, TypedResponse } from "hono"

/**
 * Responds 202 to a client that polls, so it sends the request again.
 */
export function toPendingResponse(context: Context): Response & TypedResponse<PendingResponse, 202, "json"> {
	return context.json<PendingResponse, 202>({ status: "pending" }, 202)
}
