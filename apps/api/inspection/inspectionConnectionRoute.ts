import { inspectionConnectionChange } from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import {
	changeInspectionConnection,
	inspectionConnectionStateFor,
} from "@carlnotes/pipeline/inspections/inspectionConnection"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentSessionId, currentUser } from "../currentUser"
import { storeBillingRateLimiter } from "../rateLimit"

// Session-only access. No URL, request field or admin override can choose another billing owner.
export const inspectionConnectionRoute = new Hono<AppEnv>()
	.use("/inspection-provider", async (c, next) => {
		c.header("Cache-Control", "private, no-store")
		if (!currentUser(c) || !currentSessionId(c)) {
			return c.json({ error: "Sign in to manage model access." }, 401)
		}
		await next()
	})
	.get("/inspection-provider", async (c) => {
		const ownerId = currentUser(c)
		if (!ownerId) {
			return c.json({ error: "Sign in to manage model access." }, 401)
		}
		return c.json(await inspectionConnectionStateFor(ownerId))
	})
	.post("/inspection-provider", storeBillingRateLimiter, async (c) => {
		const ownerId = currentUser(c)
		if (!ownerId) {
			return c.json({ error: "Sign in to manage model access." }, 401)
		}
		// Never return validation details for credential-bearing requests.
		if (!c.req.header("Content-Type")?.startsWith("application/json")) {
			return c.json({ error: "Use JSON." }, 415)
		}
		const input = inspectionConnectionChange.safeParse(await c.req.json().catch(() => null))
		if (!input.success) {
			return c.json({ error: "Check your provider settings." }, 400)
		}
		if (input.data.action !== "remove") {
			const [billing] = await db
				.select({ payer: billingSubscriptions.inspectionPayer })
				.from(billingSubscriptions)
				.where(eq(billingSubscriptions.userId, ownerId))
			if (billing?.payer !== "customer" || !(await isAllowed(ownerId, "inspection:create"))) {
				return c.json({ error: "Use your own model key plan to connect." }, 403)
			}
		}
		try {
			await changeInspectionConnection(ownerId, input.data)
			return c.json({ saved: true })
		} catch {
			return c.json({ error: "Could not verify this change. Refresh your settings and check provider access." }, 409)
		}
	})
