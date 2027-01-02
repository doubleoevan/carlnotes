// the state of an offer's page: what the reader may see, what the next inspections would cost the recipient, and the
// recipient's answer
import {
	fetchTransferEstimates,
	fetchTransferPage,
	sendAcceptTransferOffer,
	sendDeclineTransferOffer,
} from "@carlnotes/client/topicTransferClient"
import type {
	TransferAcceptRefusalResponse,
	TransferEstimatesResponse,
	TransferPageResponse,
} from "@carlnotes/contracts/topicTransfers"
import { type UseQueryOptions, useMutation, useQuery } from "@tanstack/react-query"

// each visit reads the offer again, and a failed read waits for the person's retry
const FRESH_QUERY_OPTIONS = { gcTime: 0, retry: false } as const satisfies Partial<UseQueryOptions>

export type TransferPageState = {
	// undefined until it loads, and null if no such offer exists
	transferPage: TransferPageResponse | null | undefined
	isLoadFailed: boolean
	reloadTransferPage: () => void
	// undefined until the estimates load
	transferEstimates: TransferEstimatesResponse | undefined
	isEstimateFailed: boolean
	// the recipient's two answers, and why the last answer changed nothing
	isAcceptingOffer: boolean
	acceptOffer: () => void
	declineOffer: () => Promise<void>
	refusedAnswer: TransferAcceptRefusalResponse | null
	isAnswerFailed: boolean
}

/**
 * Loads an offer's page once the session is known, then the estimates for its recipient. Each answer loads the page
 * again, which shows what changed.
 */
export function useTransferPage({
	offerToken,
	userId,
	isSessionPending,
}: {
	offerToken: string
	userId: string | null
	isSessionPending: boolean
}): TransferPageState {
	// what the reader may see
	const transferPageQuery = useQuery({
		...FRESH_QUERY_OPTIONS,
		queryKey: ["transfer-page", offerToken, userId],
		queryFn: ({ signal }) => fetchTransferPage(offerToken, signal),
		enabled: !isSessionPending,
	})

	// the costs, for the recipient while they can take the offer over
	const transferPage = transferPageQuery.data
	const canAcceptOffer =
		transferPage?.pageReader === "recipient" &&
		!transferPage.offerOutcome &&
		transferPage.repositoryAccess === "visible"
	const transferEstimatesQuery = useQuery({
		...FRESH_QUERY_OPTIONS,
		queryKey: ["transfer-estimates", offerToken, userId],
		queryFn: ({ signal }) => fetchTransferEstimates(offerToken, signal),
		enabled: canAcceptOffer,
	})

	// the two answers
	const answerMutationOptions = {
		retry: false,
		networkMode: "always",
		onSuccess: () => transferPageQuery.refetch(),
	} as const
	const acceptOfferMutation = useMutation({
		...answerMutationOptions,
		mutationFn: () => sendAcceptTransferOffer(offerToken),
	})
	const declineOfferMutation = useMutation({
		...answerMutationOptions,
		mutationFn: () => sendDeclineTransferOffer(offerToken),
	})
	const answerResponse = acceptOfferMutation.data ?? declineOfferMutation.data
	return {
		transferPage,
		isLoadFailed: transferPageQuery.isError,
		reloadTransferPage: () => void transferPageQuery.refetch(),
		transferEstimates: transferEstimatesQuery.data,
		isEstimateFailed: transferEstimatesQuery.isError,
		isAcceptingOffer: acceptOfferMutation.isPending,
		acceptOffer: () => {
			declineOfferMutation.reset()
			acceptOfferMutation.mutate()
		},
		declineOffer: async () => {
			// wait for the request to end. isAnswerFailed says whether the request failed
			acceptOfferMutation.reset()
			await declineOfferMutation.mutateAsync().catch(() => {})
		},
		refusedAnswer: answerResponse && "refusal" in answerResponse ? answerResponse : null,
		isAnswerFailed: acceptOfferMutation.isError || declineOfferMutation.isError,
	}
}
