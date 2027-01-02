// the typed api client for the routes of a Topic Transfer

import { PENDING_WAIT_HEADER } from "@carlnotes/contracts/pendingWork"
import { okResponse } from "@carlnotes/contracts/routeShapes"
import {
	type TopicTransferResponse,
	type TransferAcceptRefusalResponse,
	type TransferAcceptResponse,
	type TransferEstimatesResponse,
	type TransferOfferPayload,
	type TransferOfferRefusal,
	type TransferPageResponse,
	topicTransferResponse,
	transferAcceptRefusalResponse,
	transferAcceptResponse,
	transferEstimatesResponse,
	transferOfferRefusalResponse,
	transferPageResponse,
} from "@carlnotes/contracts/topicTransfers"
import type { z } from "zod"
import { type ApiResponse, apiClient, readApiErrorMessage, readApiResponse } from "./apiClient"
import { sendUntilDone } from "./pendingWork"

/**
 * Reads which Inspections of a Topic's repository the Topic's owner can offer, and the open offers.
 */
export async function fetchTopicTransfer(topicId: string, signal?: AbortSignal): Promise<TopicTransferResponse> {
	const apiResponse = await apiClient().api.topics[":id"].transfer.$get(
		{ param: { id: topicId } },
		{ init: { signal } },
	)
	return readTransferResponse({ responseSchema: topicTransferResponse, apiResponse, requestName: "transfer read" })
}

/**
 * Offers Inspections to one person. Returns the new state, or the refusal if no offer was made. Any other failure
 * throws an error with the api's reason.
 */
export async function sendTransferOffer(
	topicId: string,
	offerPayload: TransferOfferPayload,
): Promise<TopicTransferResponse | { refusal: TransferOfferRefusal | "unknown" }> {
	const apiResponse = await apiClient().api.topics[":id"].transfer.$post({ param: { id: topicId }, json: offerPayload })
	return (
		(await readTransferRefusal(transferOfferRefusalResponse, apiResponse)) ??
		readTransferResponse({ responseSchema: topicTransferResponse, apiResponse, requestName: "transfer offer" })
	)
}

/**
 * Withdraws the open offer of a Topic with all its Inspections. Returns the new state.
 */
export async function sendWithdrawTransferOffer(topicId: string): Promise<TopicTransferResponse> {
	const apiResponse = await apiClient().api.topics[":id"].transfer.$delete({ param: { id: topicId } })
	return readTransferResponse({
		responseSchema: topicTransferResponse,
		apiResponse,
		requestName: "transfer withdrawal",
	})
}

/**
 * Reads the page of an offer with only what the caller may see, or null if the offer doesn't exist.
 */
export async function fetchTransferPage(
	offerToken: string,
	signal?: AbortSignal,
): Promise<TransferPageResponse | null> {
	const apiResponse = await apiClient().api["topic-transfers"][":token"].$get(toOfferTokenParam(offerToken), {
		init: { signal },
	})
	return apiResponse.status === 404
		? null
		: readTransferResponse({ responseSchema: transferPageResponse, apiResponse, requestName: "transfer page read" })
}

/**
 * Reads what the next Inspection of each offered Topic would cost the recipient. It polls while the inspections worker
 * makes the estimates.
 */
export async function fetchTransferEstimates(
	offerToken: string,
	signal?: AbortSignal,
): Promise<TransferEstimatesResponse> {
	const apiResponse = await sendUntilDone(
		(pendingWait) =>
			apiClient().api["topic-transfers"][":token"].estimates.$post(toOfferTokenParam(offerToken), {
				headers: { [PENDING_WAIT_HEADER]: pendingWait },
				init: { signal },
			}),
		signal,
	)
	return readTransferResponse({
		responseSchema: transferEstimatesResponse,
		apiResponse,
		requestName: "transfer estimates",
	})
}

/**
 * Takes the offered Inspections over. Returns the Inspections that the recipient now owns, or the refusal. Any other
 * failure throws an error with the api's reason.
 */
export async function sendAcceptTransferOffer(
	offerToken: string,
): Promise<TransferAcceptResponse | TransferAcceptRefusalResponse> {
	const apiResponse = await apiClient().api["topic-transfers"][":token"].accept.$post(toOfferTokenParam(offerToken))
	return (
		(await readTransferRefusal(transferAcceptRefusalResponse, apiResponse)) ??
		readTransferResponse({ responseSchema: transferAcceptResponse, apiResponse, requestName: "takeover" })
	)
}

/**
 * Declines an offer. Returns null, or the refusal if nothing changed. Any other failure throws an error with the api's
 * reason.
 */
export async function sendDeclineTransferOffer(offerToken: string): Promise<TransferAcceptRefusalResponse | null> {
	const apiResponse = await apiClient().api["topic-transfers"][":token"].decline.$post(toOfferTokenParam(offerToken))
	const declineRefusal = await readTransferRefusal(transferAcceptRefusalResponse, apiResponse)
	if (!declineRefusal) {
		await readTransferResponse({ responseSchema: okResponse, apiResponse, requestName: "transfer decline" })
	}
	return declineRefusal
}

// build the route param of an offer's token. an encoded token with a slash in it can't name another route
function toOfferTokenParam(offerToken: string): { param: { token: string } } {
	return { param: { token: encodeURIComponent(offerToken) } }
}

// read the refusal in a failed response, or null if the response holds none
async function readTransferRefusal<Schema extends z.ZodType>(
	refusalSchema: Schema,
	apiResponse: ApiResponse & { clone: () => ApiResponse },
): Promise<z.output<Schema> | null> {
	if (apiResponse.ok) {
		return null
	}

	// read a copy, because the error message reads the same response again
	const refusalBody: unknown = await apiResponse
		.clone()
		.json()
		.catch(() => null)
	return refusalSchema.safeParse(refusalBody).data ?? null
}

// read a response's parsed body, or throw an error with the api's reason
async function readTransferResponse<Schema extends z.ZodType>({
	responseSchema,
	apiResponse,
	requestName,
}: {
	responseSchema: Schema
	apiResponse: ApiResponse
	requestName: string
}): Promise<z.output<Schema>> {
	if (!apiResponse.ok) {
		throw new Error((await readApiErrorMessage(apiResponse)) ?? `${requestName} failed: ${apiResponse.status}`)
	}
	return readApiResponse(responseSchema, apiResponse)
}
