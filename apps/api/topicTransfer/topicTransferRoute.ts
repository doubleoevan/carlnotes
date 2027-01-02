// the sender's routes of a Topic Transfer: what the sender can offer, a new offer and its withdrawal.
// each route takes an admin who owns the Topic and is signed in with their own session

import { type TransferOfferRefusal, transferOfferPayload } from "@carlnotes/contracts/topicTransfers"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { type Context, Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { toolCallerRateLimiter } from "../rateLimit"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { createTransferOffer, readTopicTransfer, withdrawTransferOffer } from "./transferOffers"

// the http status of each refused offer
const HTTP_STATUS_BY_REFUSAL = {
	limited: 429,
	notAccepting: 403,
	unknownPerson: 422,
	changed: 409,
	emailFailed: 502,
} as const satisfies Record<TransferOfferRefusal, number>

export const topicTransferRoute = new Hono<AppEnv>()
	.get("/topics/:id/transfer", async (context) => {
		// return what the sender can offer and the open offers
		const transferSender = await readTransferSender(context)
		if (transferSender instanceof Response) {
			return transferSender
		}
		return context.json(await readTopicTransfer(transferSender))
	})
	.post("/topics/:id/transfer", toolCallerRateLimiter, zValidator("json", transferOfferPayload), async (context) => {
		// turn away everybody but the owning admin
		const transferSender = await readTransferSender(context)
		if (transferSender instanceof Response) {
			return transferSender
		}

		// make the offer, or return why it can't be made
		const offerPayload = context.req.valid("json")
		const offerRefusal = await createTransferOffer({
			senderUserId: transferSender.senderUserId,
			topicId: transferSender.topicId,
			offerPayload,
		})
		if (offerRefusal) {
			trackEvent("topic_transfer_refused", transferSender.senderUserId, {
				...toAnalyticsProperties(context),
				step: "offer",
				reason: offerRefusal,
			})
			return context.json({ refusal: offerRefusal }, HTTP_STATUS_BY_REFUSAL[offerRefusal])
		}

		// count the offer without naming the recipient or the repository
		trackEvent("topic_transfer_offered", transferSender.senderUserId, {
			...toAnalyticsProperties(context),
			inspectionCount: new Set(offerPayload.topicIds).size,
			recipientKind: "userId" in offerPayload.recipient ? "account" : "address",
		})
		return context.json(await readTopicTransfer(transferSender))
	})
	.delete("/topics/:id/transfer", async (context) => {
		// turn away everybody but the owning admin
		const transferSender = await readTransferSender(context)
		if (transferSender instanceof Response) {
			return transferSender
		}

		// withdraw the offer. an offer that ended in the meantime sends no event
		if (await withdrawTransferOffer({ senderUserId: transferSender.senderUserId, topicId: transferSender.topicId })) {
			trackEvent("topic_transfer_withdrawn", transferSender.senderUserId, toAnalyticsProperties(context))
		}
		return context.json(await readTopicTransfer(transferSender))
	})

// the signed-in owner who may hand the Topic over, or the response that turns the request away.
// a Topic that the user can't open returns the same as a missing Topic
async function readTransferSender(
	context: Context<AppEnv>,
): Promise<{ senderUserId: string; topicId: string } | Response> {
	// reject a signed-out visitor
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// load the Topic, and check that the user may hand the Topic over
	const viewableTopic = await loadViewableTopic(userId, context.req.param("id") ?? "")
	if (!viewableTopic) {
		return context.json({ error: "not found" }, 404)
	}
	return (await isAllowed(userId, "topic:transfer", viewableTopic))
		? { senderUserId: userId, topicId: viewableTopic.id }
		: context.json({ error: "forbidden" }, 403)
}
