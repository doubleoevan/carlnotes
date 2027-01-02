// what Activity says about a person's offers: the open offers to the person, and how the person's own offers ended.
// an agent lists all of a person's offers, and neither read marks an offer as seen

import { isDoneWithin } from "@carlnotes/contracts/time"
import type { TransferNotice } from "@carlnotes/contracts/topicTransfers"
import { readBadgeCache } from "@carlnotes/db/badgeCache"
import { loadUserEmail } from "@carlnotes/db/inviteFilters"
import { toTransferNoticeFilter, toUserTransferOfferFilter } from "@carlnotes/db/topicTransfers"
import { canNameRepositoryToRecipient, readOfferedRepositoryVisibility } from "./offeredRepositoryAccess"
import { loadTransferOffers, type TransferOffer } from "./transferOfferRows"

// how long a list waits for GitHub before it leaves out the name of a repository
const REPOSITORY_NAME_WAIT_MS = 2_000

/**
 * Returns the offers on a person's Activity, newest first.
 * An offer that ran out leaves the list when the cache expires, at most five minutes later.
 */
export function loadTransferNotices({
	userId,
	version,
}: {
	userId: string
	version?: string
}): Promise<TransferNotice[]> {
	return readBadgeCache(
		"transferNotices",
		userId,
		async () => {
			const userEmail = await loadUserEmail(userId)
			const transferOffers = userEmail ? await loadTransferOffers(toTransferNoticeFilter({ userId, ...userEmail })) : []
			return Promise.all(transferOffers.map((transferOffer) => toTransferNotice(transferOffer, userId)))
		},
		version,
	)
}

// a notice for Activity. a sent offer is always new, because it leaves the list once its sender opens the page
async function toTransferNotice(transferOffer: TransferOffer, userId: string): Promise<TransferNotice> {
	const { isSentByUser, ...listedOffer } = await toListedOffer(transferOffer, userId)
	return { ...listedOffer, isNew: isSentByUser || transferOffer.recipientSeenAt === null }
}

// an offer as an agent lists it for its sender or its recipient
export type ListedTransferOffer = Omit<TransferNotice, "isNew"> & { isSentByUser: boolean }

// the most offers that an agent lists, because each repository name can take a request to GitHub
const LISTED_OFFER_COUNT = 20

/**
 * Returns the newest offers that a person received or made, with the open offers first, and the count of all offers.
 */
export async function loadUserTransferOffers(
	userId: string,
): Promise<{ listedOffers: ListedTransferOffer[]; offerCount: number }> {
	const userEmail = await loadUserEmail(userId)
	const transferOffers = userEmail ? await loadTransferOffers(toUserTransferOfferFilter({ userId, ...userEmail })) : []

	// put the open offers first, and keep the order of both parts
	const openOffers = transferOffers.filter(({ outcome }) => outcome === null)
	const endedOffers = transferOffers.filter(({ outcome }) => outcome !== null)
	const offersToList = [...openOffers, ...endedOffers].slice(0, LISTED_OFFER_COUNT)
	return {
		listedOffers: await Promise.all(offersToList.map((transferOffer) => toListedOffer(transferOffer, userId))),
		offerCount: transferOffers.length,
	}
}

// an offer as its sender or its recipient reads it
async function toListedOffer(transferOffer: TransferOffer, userId: string): Promise<ListedTransferOffer> {
	const isSentByUser = transferOffer.senderUserId === userId
	return {
		offerToken: transferOffer.token,
		isSentByUser,
		otherPersonName: isSentByUser
			? (transferOffer.recipientUsername ?? transferOffer.recipientEmail ?? "Someone")
			: transferOffer.senderUsername,
		repositoryName: (await canNameRepository(transferOffer, userId))
			? transferOffer.offeredRepository.repositoryName
			: null,
		inspectionKinds: transferOffer.offeredTopics.map(({ inspectionKind }) => inspectionKind),
		offerOutcome: transferOffer.outcome,
		offerExpiresAt: transferOffer.expiresAt.toISOString(),
	}
}

// whether a list names the repository to this person. the Inspections' owner always reads the name.
// an ended offer names only a public repository. a private repository of an open offer needs the recipient's own access
async function canNameRepository(
	{ currentOwnerId, outcome, offeredRepository }: TransferOffer,
	userId: string,
): Promise<boolean> {
	if (currentOwnerId === userId) {
		return true
	}

	// the count beside Activity waits for this list, so a slow response from GitHub counts only for a later list
	const repositoryVisibilityCheck = outcome
		? readOfferedRepositoryVisibility(offeredRepository).then((githubVisibility) => githubVisibility === "public")
		: canNameRepositoryToRecipient({ recipientUserId: userId, offeredRepository })
	return (await isDoneWithin(repositoryVisibilityCheck, REPOSITORY_NAME_WAIT_MS)) && repositoryVisibilityCheck
}
