import { inspectionConnectionChange } from "@carlnotes/contracts/inspectionProviders"
import { db } from "@carlnotes/db"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import {
	changeInspectionConnection,
	inspectionConnectionStateFor,
} from "@carlnotes/pipeline/inspections/inspectionConnection"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentSessionId, currentUser } from "../currentUser"
import { storeBillingRateLimiter } from "../rateLimit"

// Session-only access. No URL, request field or admin override can choose another billing owner.
export const inspectionConnectionRoute = new Hono<AppEnv>()
	// every response stays out of caches, and a request needs a signed-in session
	.use("/inspection-provider", async (context, next) => {
		context.header("Cache-Control", "private, no-store")
		if (!currentUser(context) || !currentSessionId(context)) {
			return context.json({ error: "Sign in to manage model access." }, 401)
		}
		await next()
	})
	// the signed-in user's connection state
	.get("/inspection-provider", async (context) => {
		const ownerId = currentUser(context)
		if (!ownerId) {
			return context.json({ error: "Sign in to manage model access." }, 401)
		}
		return context.json(await inspectionConnectionStateFor(ownerId))
	})
	// a change to the signed-in user's connection, sent as JSON under the store billing rate limit
	.post(
		"/inspection-provider",
		storeBillingRateLimiter,
		async (context, next) => {
			if (!context.req.header("Content-Type")?.toLowerCase().startsWith("application/json")) {
				return context.json({ error: "Use JSON." }, 415)
			}
			await next()
		},
		// Never return validation details for credential-bearing requests.
		zValidator("json", inspectionConnectionChange, (validationResult, context) => {
			if (!validationResult.success) {
				return context.json({ error: "Check your provider settings." }, 400)
			}
		}),
		async (context) => {
			const ownerId = currentUser(context)
			if (!ownerId) {
				return context.json({ error: "Sign in to manage model access." }, 401)
			}

			// every change but a removal needs your own model key plan and the right to create an Inspection
			const connectionChange = context.req.valid("json")
			if (connectionChange.action !== "remove") {
				const [billingSubscription] = await db
					.select({ payer: billingSubscriptions.inspectionPayer })
					.from(billingSubscriptions)
					.where(eq(billingSubscriptions.userId, ownerId))

				// reject a plan that does not bill the model provider to the customer, or a user without the Inspection permission
				if (billingSubscription?.payer !== "customer" || !(await isAllowed(ownerId, "inspection:create"))) {
					return context.json({ error: "Use your own model key plan to connect." }, 403)
				}
			}

			// save the change, and turn any failure into a conflict
			try {
				await changeInspectionConnection(ownerId, connectionChange)
				return context.json({ saved: true })
			} catch {
				return context.json(
					{ error: "Could not verify this change. Refresh your settings and check provider access." },
					409,
				)
			}
		},
	)
