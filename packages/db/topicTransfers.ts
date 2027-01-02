// the filters for Transfer Offers: the open ones, the ones on a person's Activity page and all of a person's offers.
// also what a takeover changes for the reports from before it: who pays for later work on them

import { and, eq, gt, isNotNull, isNull, lte, ne, notExists, or, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { toNotUserBlockedAuthorFilter } from "./contentFilters"
import { db } from "./index"
import { toRecipientFilter, type UserWithEmail } from "./inviteFilters"
import { inspectionRepositories } from "./schema/inspectionRepositories"
import { inspections } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"
import { topics } from "./schema/topics"
import { topicTransferOffers } from "./schema/topicTransfers"

/**
 * Returns the filter for the open Transfer Offers.
 * An offer is open until a person ends it or its end date passes.
 */
export function isOpenTransferOffer(): SQL | undefined {
	return and(isNull(topicTransferOffers.endedAt), gt(topicTransferOffers.expiresAt, new Date()))
}

/**
 * Returns the filter for the Inspections that started after the last takeover of their Topic.
 * Nobody pays for more work on an Inspection from before a takeover, and no later Inspection goes on with it.
 */
export function toInspectionStartedAfterTakeoverFilter(): SQL {
	return toStartedAfterTakeoverFilter({ topicId: inspections.topicId, startedAt: inspections.startedAt })
}

/**
 * Returns the SQL expression for the user who pays for a podcast episode's film.
 * It is whoever paid for the podcast episode, or the Topic's owner if the Topic was taken over since.
 */
export function toTopicVideoBilledUserId(): SQL<string> {
	const isStartedAfterTakeover = toStartedAfterTakeoverFilter({
		topicId: podcastEpisodes.topicId,
		startedAt: podcastEpisodes.createdAt,
	})
	return sql<string>`case when ${isStartedAfterTakeover} then ${podcastEpisodes.billedUserId} else ${topics.ownerId} end`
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

// returns the filter for the rows that started after the last takeover of their Topic. the repository stores the time,
// because an accepted offer is deleted with the account of its sender or its recipient
function toStartedAfterTakeoverFilter({ topicId, startedAt }: { topicId: AnyPgColumn; startedAt: AnyPgColumn }): SQL {
	return notExists(
		db
			.select({ topicId: inspectionRepositories.topicId })
			.from(inspectionRepositories)
			.where(and(eq(inspectionRepositories.topicId, topicId), gt(inspectionRepositories.takenOverAt, startedAt))),
	)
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
