// the contracts of the Topic Transfer routes

import { z } from "zod"
import type { ApiRouteContract } from "./apiRouteContracts"
import { idParam, okResponse } from "./routeShapes"
import {
	topicTransferResponse,
	transferAcceptResponse,
	transferEstimatesResponse,
	transferOfferPayload,
	transferPageResponse,
} from "./topicTransfers"

// the token of the offer that a request names
const offerTokenParam = z.object({ token: z.string() })

// the entries, in client function order
export const topicTransferRouteContracts: Record<string, ApiRouteContract> = {
	"topicTransferClient.fetchTopicTransfer": {
		method: "GET",
		path: "/api/topics/:id/transfer",
		params: idParam,
		response: topicTransferResponse,
	},
	"topicTransferClient.sendTransferOffer": {
		method: "POST",
		path: "/api/topics/:id/transfer",
		params: idParam,
		body: { json: transferOfferPayload },
		response: topicTransferResponse,
	},
	"topicTransferClient.sendWithdrawTransferOffer": {
		method: "DELETE",
		path: "/api/topics/:id/transfer",
		params: idParam,
		response: topicTransferResponse,
	},
	"topicTransferClient.fetchTransferPage": {
		method: "GET",
		path: "/api/topic-transfers/:token",
		params: offerTokenParam,
		response: transferPageResponse,
	},
	"topicTransferClient.fetchTransferEstimates": {
		method: "POST",
		path: "/api/topic-transfers/:token/estimates",
		params: offerTokenParam,
		response: transferEstimatesResponse,
	},
	"topicTransferClient.sendAcceptTransferOffer": {
		method: "POST",
		path: "/api/topic-transfers/:token/accept",
		params: offerTokenParam,
		response: transferAcceptResponse,
	},
	"topicTransferClient.sendDeclineTransferOffer": {
		method: "POST",
		path: "/api/topic-transfers/:token/decline",
		params: offerTokenParam,
		response: okResponse,
	},
}
