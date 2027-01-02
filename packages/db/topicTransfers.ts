// the filters for Transfer Offers: the open ones, the ones on a person's Activity page and all of a person's offers

import { and, eq, gt, isNotNull, isNull, lte, ne, or, type SQL } from "drizzle-orm"
import { toNotUserBlockedAuthorFilter } from "./contentFilters"
import { toRecipientFilter, type UserWithEmail } from "./inviteFilters"
import { topicTransferOffers } from "./schema/topicTransfers"

/**
 * Returns the filter for the open Transfer Offers.
 * An offer is open until a person ends it or its end date passes.
 */
export function isOpenTransferOffer(): SQL | undefined {
	return and(isNull(topicTransferOffers.endedAt), gt(topicTransferOffers.expiresAt, new Date()))
}

/**
 * Returns the filter for the Transfer Offers on a person's Activity page.
 * It finds each open offer to the person, and each ended offer that the person sent and hasn't opened since.
 */
export function toTransferNoticeFilter(userWithEmail: UserWithEmail): SQL | undefined {
	return or(and(isOpenTransferOffer(), toReceivedOfferFilter(userWithEmail)), toUnseenOfferEndFilter(userWithEmail))
}

/**
 * Returns the filter for the Transfer Offers that count as new on a person's Activity page.
 * It leaves out an open offer that the person has opened.
 */
export function toNewTransferNoticeFilter(userWithEmail: UserWithEmail): SQL | undefined {
	const unopenedOfferFilter = and(
		isOpenTransferOffer(),
		isNull(topicTransferOffers.recipientSeenAt),
		toReceivedOfferFilter(userWithEmail),
	)
	return or(unopenedOfferFilter, toUnseenOfferEndFilter(userWithEmail))
}

/**
 * Returns the filter for every open or ended Transfer Offer that a person received or sent.
 */
export function toUserTransferOfferFilter(userWithEmail: UserWithEmail): SQL | undefined {
	return or(toReceivedOfferFilter(userWithEmail), eq(topicTransferOffers.senderUserId, userWithEmail.userId))
}

// returns the filter for the offers to a person, without those of a sender whom the person blocked
function toReceivedOfferFilter(userWithEmail: UserWithEmail): SQL | undefined {
	return and(
		toRecipientFilter(
			{ userId: topicTransferOffers.recipientUserId, email: topicTransferOffers.recipientEmail },
			userWithEmail,
		),
		toNotUserBlockedAuthorFilter(userWithEmail.userId, topicTransferOffers.senderUserId),
	)
}

// returns the filter for the ended offers that the person sent, didn't withdraw and hasn't opened since
function toUnseenOfferEndFilter({ userId }: UserWithEmail): SQL | undefined {
	return and(
		eq(topicTransferOffers.senderUserId, userId),
		isNull(topicTransferOffers.senderSeenAt),
		or(
			and(isNotNull(topicTransferOffers.outcome), ne(topicTransferOffers.outcome, "withdrawn")),
			and(isNull(topicTransferOffers.outcome), lte(topicTransferOffers.expiresAt, new Date())),
		),
	)
}
