// the routes of an offer's page, which everybody can open, and of its link's card.
// only the recipient, signed in with their own session, gets the estimates and takes over or declines

import { PENDING_WAIT_HEADER, toPendingWait } from "@carlnotes/contracts/pendingWork"
import { isOfferToken, type TransferAcceptRefusal } from "@carlnotes/contracts/topicTransfers"
import { trackEvent } from "@carlnotes/server/analytics"
import { type Context, Hono } from "hono"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { toPendingResponse } from "../pendingResponse"
import { toolCallerRateLimiter } from "../rateLimit"
import { acceptTransferOffer, declineTransferOffer, type RefusedTransfer } from "./acceptTransferOffer"
import { readTransferEstimates } from "./transferEstimates"
import { readTransferPage } from "./transferPage"
import { toTransferCardResponse } from "./transferPreview"

// the http status of each refused answer
const HTTP_STATUS_BY_REFUSAL = {
	ended: 410,
	notRecipient: 403,
	accountUnavailable: 403,
	inspectionRunning: 409,
	alreadyInspected: 409,
	repositoryUnavailable: 409,
} as const satisfies Record<TransferAcceptRefusal, number>

export const transferPageRoute = new Hono<AppEnv>()
	// register the card's route first, because the token's route also matches the card's path
	.get("/topic-transfers/preview.png", toTransferCardResponse)
	.get("/topic-transfers/:token", async (context) => {
		// keep the page out of every cache, because the page differs for each person who asks
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const offerToken = context.req.param("token")
		const transferPage = isOfferToken(offerToken)
			? await readTransferPage({ offerToken, userId: currentUser(context) })
			: null
		return transferPage ? context.json(transferPage) : context.json({ error: "not found" }, 404)
	})
	.post("/topic-transfers/:token/estimates", toolCallerRateLimiter, async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// return the prices of the next Inspections. the client asks again while the worker reads the repository
		const transferEstimates = await readTransferEstimates({
			offerToken: context.req.param("token"),
			userId,
			pendingWait: toPendingWait(context.req.header(PENDING_WAIT_HEADER)),
		})
		if (transferEstimates === "pending") {
			return toPendingResponse(context)
		}
		return transferEstimates ? context.json(transferEstimates) : context.json({ error: "not found" }, 404)
	})
	.post("/topic-transfers/:token/accept", toolCallerRateLimiter, async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// return the Inspections that the recipient owns now, or why nothing changed
		const acceptTransferOfferResult = await acceptTransferOffer({
			offerToken: context.req.param("token"),
			userId,
			analyticsProperties: toAnalyticsProperties(context),
		})
		return "refusal" in acceptTransferOfferResult
			? toRefusedResponse(context, { ...acceptTransferOfferResult, userId, offerAnswer: "accept" })
			: context.json(acceptTransferOfferResult)
	})
	.post("/topic-transfers/:token/decline", toolCallerRateLimiter, async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// decline the offer, or return why nothing changed
		const refusedTransfer = await declineTransferOffer({ offerToken: context.req.param("token"), userId })
		if (refusedTransfer) {
			return toRefusedResponse(context, { ...refusedTransfer, userId, offerAnswer: "decline" })
		}
		trackEvent("topic_transfer_declined", userId, toAnalyticsProperties(context))
		return context.json({ ok: true })
	})

// track a refused answer without naming its offer, and return why nothing changed
function toRefusedResponse(
	context: Context<AppEnv>,
	{
		refusal,
		existingTopic,
		userId,
		offerAnswer,
	}: RefusedTransfer & { userId: string; offerAnswer: "accept" | "decline" },
): Response {
	trackEvent("topic_transfer_refused", userId, {
		...toAnalyticsProperties(context),
		step: offerAnswer,
		reason: refusal,
	})
	return context.json({ refusal, existingTopic }, HTTP_STATUS_BY_REFUSAL[refusal])
}
