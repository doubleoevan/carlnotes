// the transfer modal's state: what the sender can offer, the picked recipient and Inspections, and each request
import { fetchTopicTransfer, sendTransferOffer, sendWithdrawTransferOffer } from "@carlnotes/client/topicTransferClient"
import type { SearchedUser } from "@carlnotes/contracts/admin"
import type { SentTransferOffer, TopicTransferResponse } from "@carlnotes/contracts/topicTransfers"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { REQUEST_FAILED_TEXT } from "../lib/sessionCopy"
import { TRANSFER_OFFER_REFUSAL_LINES } from "../lib/topicTransfer"

// the person that the sender picked: a user, or an address that no account has
export type PickedRecipient = { user: SearchedUser } | { email: string }

export type TopicTransferState = {
	// undefined until it loads
	topicTransfer: TopicTransferResponse | undefined
	isLoadFailed: boolean
	reloadTopicTransfer: () => void
	// every Inspection is picked until the sender leaves it out
	pickedTopicIds: string[]
	togglePickedTopic: (topicId: string) => void
	recipient: PickedRecipient | null
	pickRecipient: (recipient: PickedRecipient) => void
	// isRequestPending is true while a request is under way. errorLine says why the last request changed nothing
	isRequestPending: boolean
	errorLine: string | null
	sendOffer: () => void
	withdrawOffer: (openOffer: SentTransferOffer) => void
}

/**
 * Loads what the sender can offer, and sends and withdraws Transfer Offers.
 * A refused offer keeps the sender's picks.
 */
export function useTopicTransfer(topicId: string): TopicTransferState {
	// read the state again each time that the modal opens
	const queryClient = useQueryClient()
	const topicTransferQueryKey = ["topic-transfer", topicId]
	const transferQuery = useQuery({
		queryKey: topicTransferQueryKey,
		queryFn: ({ signal }) => fetchTopicTransfer(topicId, signal),
		gcTime: 0,
		retry: false,
	})

	// keep the picked recipient, and the Inspections that the sender leaves out
	const [recipient, setRecipient] = useState<PickedRecipient | null>(null)
	const [leftOutTopicIds, setLeftOutTopicIds] = useState<string[]>([])
	const offerableTopicIds = transferQuery.data?.offerableTopics.map((offerableTopic) => offerableTopic.topicId) ?? []
	const pickedTopicIds = offerableTopicIds.filter((offerableTopicId) => !leftOutTopicIds.includes(offerableTopicId))

	// show the state that a request returns, or why it changed nothing
	const transferMutation = useMutation({
		mutationFn: (sendTransferRequest: () => ReturnType<typeof sendTransferOffer>) => sendTransferRequest(),
		retry: false,
		networkMode: "always",
		onSuccess: async (transferRequestResult) => {
			// reload the state, because a refusal can come from a change that the modal doesn't show yet
			if ("refusal" in transferRequestResult) {
				void queryClient.invalidateQueries({ queryKey: topicTransferQueryKey })
				return
			}

			// a read that started before the request would put the old state back
			await queryClient.cancelQueries({ queryKey: topicTransferQueryKey })
			queryClient.setQueryData(topicTransferQueryKey, transferRequestResult)
			setRecipient(null)
			setLeftOutTopicIds([])
		},
		onError: (error) => console.error("transfer request failed", error),
	})
	const offerRefusal =
		transferMutation.data && "refusal" in transferMutation.data ? transferMutation.data.refusal : null
	const refusalLine = offerRefusal && TRANSFER_OFFER_REFUSAL_LINES[offerRefusal]
	return {
		topicTransfer: transferQuery.data,
		isLoadFailed: transferQuery.isError,
		reloadTopicTransfer: () => void transferQuery.refetch(),
		pickedTopicIds,
		togglePickedTopic: (toggledTopicId) =>
			setLeftOutTopicIds((currentLeftOutTopicIds) =>
				currentLeftOutTopicIds.includes(toggledTopicId)
					? currentLeftOutTopicIds.filter((leftOutTopicId) => leftOutTopicId !== toggledTopicId)
					: [...currentLeftOutTopicIds, toggledTopicId],
			),
		recipient,
		pickRecipient: (pickedRecipient) => {
			// clear the last refusal, because it doesn't describe the new recipient
			transferMutation.reset()
			setRecipient(pickedRecipient)
		},
		isRequestPending: transferMutation.isPending,
		errorLine: transferMutation.isError ? REQUEST_FAILED_TEXT : refusalLine,
		sendOffer: () => {
			if (recipient && pickedTopicIds.length > 0) {
				transferMutation.mutate(() =>
					sendTransferOffer(topicId, {
						topicIds: pickedTopicIds,
						recipient: "user" in recipient ? { userId: recipient.user.id } : { email: recipient.email },
					}),
				)
			}
		},
		// name the offer by its first Inspection, because a withdrawal ends the whole offer
		withdrawOffer: ({ offeredTopics: [offeredTopic] }) => {
			if (offeredTopic) {
				transferMutation.mutate(() => sendWithdrawTransferOffer(offeredTopic.topicId))
			}
		},
	}
}
