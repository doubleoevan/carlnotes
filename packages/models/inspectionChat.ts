import { createHash } from "node:crypto"
import type { InspectionTokenCounts } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type CustomerChat,
	type CustomerChatRole,
	reserveInspectionChatAttempt,
	settleInspectionChatAttempt,
} from "@carlnotes/db/inspectionChat"
import { InspectionProviderError, invokeInspectionChat } from "@carlnotes/server/inspectionProviderProbe"
import { toInspectionTokenCounts, toTokenCostDollars } from "./inspectionModelCallUsage"
import { prepareInspectionModelRequest } from "./inspectionProviderRequest"

/**
 * Reserves each SDK dispatch on the owner's account before sending it to the adapter.
 */
export function customerChatFetch(
	customerChat: CustomerChat,
	chatRole: CustomerChatRole,
): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
	return async (input, init) => {
		try {
			const { testedSelection } = customerChat
			if (!testedSelection) {
				throw new Error("Missing inspection grant")
			}

			// bound the request and reserve once per physical call
			const { body: requestBody, pendingCents } = await prepareInspectionModelRequest({
				requestInput: input,
				requestOptions: init,
				modelRates: testedSelection.rates,
			})
			const { id: attemptId, credential: providerCredential } = await reserveInspectionChatAttempt(
				customerChat,
				chatRole,
				pendingCents,
			)
			const adapterAbortController = new AbortController()
			const adapterSignal = init?.signal
				? AbortSignal.any([init.signal, adapterAbortController.signal])
				: adapterAbortController.signal
			const providerFrames = invokeInspectionChat(
				{
					role: "chat",
					ownerId: customerChat.ownerId,
					inspectionId: customerChat.logicalCallId,
					version: testedSelection.credentialVersion,
					credential: providerCredential,
					modelId: testedSelection.providerModelId,
					effort: "high",
					body: requestBody,
				},
				adapterSignal,
			)
			return await toChatSdkResponse({
				providerFrames,
				attemptId,
				ownerId: customerChat.ownerId,
				rates: testedSelection.rates,
				isStreaming: requestBody.stream === true,
				adapterAbortController,
			})
		} catch {
			throw new Error("Inspection chat unavailable")
		}
	}
}

type ChatResponseOptions = {
	providerFrames: AsyncIterable<unknown>
	attemptId: string
	ownerId: string
	rates: NonNullable<CustomerChat["testedSelection"]>["rates"]
	isStreaming: boolean
	adapterAbortController: AbortController
}

type ProviderChatFrame = { id?: string; usage?: Parameters<typeof toInspectionTokenCounts>[0] }

// a stream can report usage before a disconnect. settle in both cases before closing the SDK response
async function consumeProviderFrames(
	{ providerFrames, attemptId, ownerId, rates }: ChatResponseOptions,
	responseController?: ReadableStreamDefaultController<Uint8Array>,
): Promise<unknown> {
	// only the hashed receipt and measured counters reach the attempt row
	let lastProviderFrame: ProviderChatFrame | undefined
	let receiptHash: string | null = null
	let tokens: InspectionTokenCounts | null = null
	let hasConfirmedRefusal = false
	let isResponseComplete = false
	try {
		for await (const providerFrame of providerFrames) {
			// LiteLLM can send usage in a separate chunk with no choices
			lastProviderFrame = providerFrame as ProviderChatFrame
			if (typeof lastProviderFrame.id === "string" && !receiptHash) {
				receiptHash = createHash("sha256").update(lastProviderFrame.id).digest("hex")
			}
			// usage can arrive separately from the text
			if (lastProviderFrame.usage) {
				tokens = toInspectionTokenCounts(lastProviderFrame.usage) ?? tokens
			}
			responseController?.enqueue(Buffer.from(`data: ${JSON.stringify(lastProviderFrame)}\n\n`))
		}
		// a stream with no completion cannot be billed as a success
		if (!lastProviderFrame) {
			throw new Error("Missing chat response")
		}
		isResponseComplete = true
		return lastProviderFrame
	} catch (error) {
		// after even one delta a rejection cannot rule out a charge
		hasConfirmedRefusal =
			!lastProviderFrame && error instanceof InspectionProviderError && error.reason !== "unconfirmed"
		throw new Error("Inspection chat unavailable")
	} finally {
		await settleInspectionChatAttempt({
			id: attemptId,
			ownerId,
			receipt: receiptHash,
			tokens,
			costDollars: tokens ? toTokenCostDollars(tokens, rates) : toRejectedCost(hasConfirmedRefusal),
			status: toChatAttemptStatus(isResponseComplete, tokens),
		})
	}
}

function toChatAttemptStatus(
	isResponseComplete: boolean,
	tokens: InspectionTokenCounts | null,
): "failed" | "succeeded" | "pending" {
	if (!isResponseComplete) {
		return "failed"
	}
	return tokens ? "succeeded" : "pending"
}
// a confirmed refusal releases the hold even without counters
function toRejectedCost(hasConfirmedRefusal: boolean): number | null {
	return hasConfirmedRefusal ? 0 : null
}

async function toChatSdkResponse(responseOptions: ChatResponseOptions): Promise<Response> {
	const { isStreaming, adapterAbortController } = responseOptions
	if (!isStreaming) {
		return Response.json(await consumeProviderFrames(responseOptions))
	}

	// stream verified deltas before settlement and propagate cancellation to the child
	const sdkResponseStream = new ReadableStream<Uint8Array>({
		async start(responseController) {
			try {
				await consumeProviderFrames(responseOptions, responseController)
				// the SDK can finish only after the attempt settles
				responseController.enqueue(Buffer.from("data: [DONE]\n\n"))
				responseController.close()
			} catch {
				responseController.error(new Error("Inspection chat unavailable"))
			}
		},
		cancel() {
			adapterAbortController.abort()
		},
	})
	return new Response(sdkResponseStream, { headers: { "content-type": "text/event-stream" } })
}
