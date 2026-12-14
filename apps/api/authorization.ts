// compatibility exports for the shared database-backed authority rules, and the request gate that checks one
// capability for the signed-in user
import { type Capability, isAllowed } from "@carlnotes/db/authorization"
import type { TypedResponse } from "hono"
import { type AppContext, currentUser } from "./currentUser"

export * from "@carlnotes/db/authorization"

/**
 * Returns the signed-in user's id if the gate grants them the capability, or the response that turns them away.
 */
export async function toAllowedUserId(
	context: AppContext,
	capability: Capability,
): Promise<string | (Response & TypedResponse<{ error: string }, 401 | 403, "json">)> {
	// reject a signed-out visitor, then anyone the gate does not grant the capability
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}
	return (await isAllowed(userId, capability)) ? userId : context.json({ error: "forbidden" }, 403)
}
