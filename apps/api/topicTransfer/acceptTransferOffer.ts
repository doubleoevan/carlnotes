// the recipient's two answers to an offer: taking the Inspections over in one transaction, or declining the offer

import type {
	TransferAcceptRefusal,
	TransferAcceptResponse,
	TransferPageTopic,
} from "@carlnotes/contracts/topicTransfers"
import { type DbTransaction, db, isDeadlock } from "@carlnotes/db"
import { hasUserBlockBetween } from "@carlnotes/db/contentFilters"
import { copyFileNotes } from "@carlnotes/db/copyFileNotes"
import { lockTopics } from "@carlnotes/db/personalSourcesLocks"
import { githubRepositoryGrants } from "@carlnotes/db/schema/inspectionRepositories"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { users } from "@carlnotes/db/schema/users"
import {
	type InspectionTransferOptions,
	type InspectionTransferRefused,
	transferInspections,
} from "@carlnotes/pipeline/inspections/transferInspections"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, eq, inArray, isNull } from "drizzle-orm"
import type { AnalyticsProperties } from "../currentUser"
import { isInviteRecipient } from "../invite/receivedInvites"
import { finishTransfer } from "./finishTransfer"
import { readRecipientRepositoryAccess, refreshOfferedRepositoryVisibility } from "./offeredRepositoryAccess"
import { changeTopicReaders, type MovedTopic } from "./topicReaders"
import {
	endTransferOffer,
	loadTransferOffer,
	loadTransferTopics,
	lockTransferOffers,
	readTransferPageReader,
	type TransferOffer,
	toTransferOutcome,
} from "./transferOfferRows"

// an answer that changed nothing, with the Inspection of the same kind that the recipient already has
export type RefusedTransfer = { refusal: TransferAcceptRefusal; existingTopic?: TransferPageTopic }

// every offered Topic moved, or none did
type TakeoverResult = { movedTopics: MovedTopic[] } | { refusal: TransferAcceptRefusal; existingTopicId?: string }

// an offer and what its takeover writes
type TakeoverOptions = { transferOffer: TransferOffer; transferOptions: InspectionTransferOptions }

/**
 * Gives the offered Inspections to the recipient, all or none.
 * Returns the Inspections that the recipient owns now, or why nothing changed.
 */
export async function acceptTransferOffer({
	offerToken,
	userId,
	analyticsProperties,
}: {
	offerToken: string
	userId: string
	analyticsProperties: AnalyticsProperties
}): Promise<TransferAcceptResponse | RefusedTransfer> {
	// load the offer. an offer is gone if all of its Topics are deleted
	const transferOffer = await loadTransferOffer(offerToken)
	if (!transferOffer) {
		return { refusal: "ended" }
	}

	// take the Topics over, and refresh what depends on their owner
	const takeoverResult = await takeOverOfferedTopics(transferOffer, userId)
	const topicIds = transferOffer.offeredTopics.map((offeredTopic) => offeredTopic.topicId)
	if ("movedTopics" in takeoverResult) {
		await finishTransfer({
			transferOffer,
			nextOwnerId: userId,
			movedTopics: takeoverResult.movedTopics,
			analyticsProperties,
		})
		return { topics: await loadTransferTopics({ ownerId: userId, topicIds }) }
	}

	// a second press finds the offer ended, and gets the Inspections that the recipient owns by now.
	// a recipient who already inspects the repository gets that Inspection
	const { refusal, existingTopicId } = takeoverResult
	const ownTopics = await loadTransferTopics({
		ownerId: userId,
		topicIds: existingTopicId ? [existingTopicId] : topicIds,
	})
	if (refusal === "ended" && ownTopics.length > 0) {
		return { topics: ownTopics }
	}
	return { refusal, ...(existingTopicId ? { existingTopic: ownTopics[0] } : {}) }
}

/**
 * Declines an offer for the recipient. Returns null, or why nothing changed.
 */
export async function declineTransferOffer({
	offerToken,
	userId,
}: {
	offerToken: string
	userId: string
}): Promise<RefusedTransfer | null> {
	// refuse a decline from anybody but the recipient
	const transferOffer = await loadTransferOffer(offerToken)
	if (transferOffer && (await readTransferPageReader(transferOffer, userId)) !== "recipient") {
		return { refusal: "notRecipient" }
	}

	// decline an offer that is still open
	const isOfferDeclined = await endTransferOffer({ offerToken, offerOutcome: "declined", recipientUserId: userId })
	return isOfferDeclined ? null : { refusal: "ended" }
}

// check the recipient and their access to the repository, and move the Topics.
// the first try finds every other refusal before a file note is copied
async function takeOverOfferedTopics(transferOffer: TransferOffer, userId: string): Promise<TakeoverResult> {
	if ((await readTransferPageReader(transferOffer, userId)) !== "recipient") {
		return { refusal: "notRecipient" }
	}
	if (transferOffer.outcome) {
		return { refusal: "ended" }
	}

	// ask GitHub who can see the repository now, and prove the recipient's own access if not everybody can see it
	const { offeredRepository, offeredTopics, senderUserId } = transferOffer
	const recipientRepositoryAccess = await readRecipientRepositoryAccess({
		recipientUserId: userId,
		offeredRepository,
		currentGitHubVisibility: await refreshOfferedRepositoryVisibility(offeredRepository),
	})
	if (recipientRepositoryAccess.repositoryAccess !== "visible") {
		return { refusal: "repositoryUnavailable" }
	}

	// move the Topics, or copy the missing file notes and try again.
	// a note that is still missing after that comes from an Inspection that started meanwhile
	const transferOptions = {
		topicIds: offeredTopics.map((offeredTopic) => offeredTopic.topicId),
		githubRepositoryId: offeredRepository.githubRepositoryId,
		formerOwnerId: senderUserId,
		nextOwnerId: userId,
		githubGrantId: recipientRepositoryAccess.githubGrantId,
		repositoryVisibility: recipientRepositoryAccess.repositoryVisibility,
	}
	const firstTakeoverResult = await moveOfferedTopics({ transferOffer, transferOptions })
	if (firstTakeoverResult) {
		return firstTakeoverResult
	}
	await copyFileNotes(transferOptions)
	return (await moveOfferedTopics({ transferOffer, transferOptions })) ?? { refusal: "inspectionRunning" }
}

// move the Topics and end the offer in one transaction, or return why the Topics can't move
// null means that a file note has no copy yet
function moveOfferedTopics(takeoverOptions: TakeoverOptions): Promise<TakeoverResult | null> {
	// try again if the transaction and another write, such as an account that closes, waited for each other
	return runWithRetries({
		attempts: 3,
		delayMs: 100,
		isRetryable: isDeadlock,
		runAttempt: () => db.transaction((transaction) => moveLockedTopics(transaction, takeoverOptions)),
	})
}

// lock and check everything that the takeover depends on, before the first write
async function moveLockedTopics(
	transaction: DbTransaction,
	{ transferOffer, transferOptions }: TakeoverOptions,
): Promise<TakeoverResult | null> {
	// lock both accounts, then the Topics, then the offer, because a deletion locks its Topic before the offer
	const transferPeopleRefusal = await checkTransferPeople(transaction, { transferOffer, transferOptions })
	if (transferPeopleRefusal) {
		return { refusal: transferPeopleRefusal }
	}
	await lockTopics(transaction, transferOptions.topicIds)
	const [offerRow] = await lockTransferOffers(transaction, eq(topicTransferOffers.token, transferOffer.token))

	// refuse an offer that ended in the meantime. the second of two presses at once finds it accepted
	if (!offerRow || toTransferOutcome(offerRow)) {
		return { refusal: "ended" }
	}
	const inspectionTransferResult = await transferInspections(transaction, transferOptions)
	if (inspectionTransferResult.status === "refused") {
		return toRefusedTakeover(inspectionTransferResult)
	}

	// change who can open each Topic
	const { nextOwnerId } = transferOptions
	const movedTopics: MovedTopic[] = []
	for (const transferredTopic of inspectionTransferResult.transferredTopics) {
		movedTopics.push(await changeTopicReaders(transaction, { transferredTopic, nextOwnerId }))
	}

	// end the locked offer, and store the account that took the Inspections over
	await transaction
		.update(topicTransferOffers)
		.set({ endedAt: new Date(), outcome: "accepted", recipientUserId: nextOwnerId })
		.where(eq(topicTransferOffers.token, transferOffer.token))
	return { movedTopics }
}

// return what the recipient reads about a refused change of owner, or null if a file note has no copy yet
function toRefusedTakeover({ refusal, existingTopicId }: InspectionTransferRefused): TakeoverResult | null {
	if (refusal === "notesMissing") {
		return null
	}
	return { refusal: refusal === "ownerChanged" ? "ended" : refusal, existingTopicId }
}

// return why one of the two people can't take part any more, or null.
// both accounts stay locked, so that neither account can start to close meanwhile
async function checkTransferPeople(
	transaction: DbTransaction,
	{ transferOffer, transferOptions: { nextOwnerId, formerOwnerId, githubGrantId } }: TakeoverOptions,
): Promise<TransferAcceptRefusal | null> {
	// lock both accounts in one order, so that two takeovers never wait for each other
	const accountRows = await transaction
		.select({
			id: users.id,
			email: users.email,
			isEmailVerified: users.emailVerified,
			closingAt: users.closingAt,
			adminBlockedAt: users.adminBlockedAt,
		})
		.from(users)
		.where(inArray(users.id, [nextOwnerId, formerOwnerId]))
		.orderBy(users.id)
		.for("no key update")

	// refuse a recipient who has changed their address since they opened the page
	const nextOwnerRow = accountRows.find((accountRow) => accountRow.id === nextOwnerId)
	const offerRecipient = { invitedUserId: transferOffer.recipientUserId, email: transferOffer.recipientEmail }
	if (nextOwnerRow && !isInviteRecipient(offerRecipient, nextOwnerRow)) {
		return "notRecipient"
	}

	// an account that closes or is blocked everywhere takes no part, and neither do two people with a block between them
	const hasTwoActiveAccounts =
		accountRows.length === 2 && accountRows.every((accountRow) => !accountRow.closingAt && !accountRow.adminBlockedAt)
	if (
		!hasTwoActiveAccounts ||
		(await hasUserBlockBetween({ userId: nextOwnerId, otherUserId: formerOwnerId, handle: transaction }))
	) {
		return "accountUnavailable"
	}

	// lock the recipient's GitHub grant, because the recipient can remove the grant at any moment
	if (!githubGrantId) {
		return null
	}
	const [activeGitHubGrant] = await transaction
		.select({ id: githubRepositoryGrants.id })
		.from(githubRepositoryGrants)
		.where(
			and(
				eq(githubRepositoryGrants.id, githubGrantId),
				eq(githubRepositoryGrants.ownerId, nextOwnerId),
				isNull(githubRepositoryGrants.revokedAt),
			),
		)
		.for("no key update")
	return activeGitHubGrant ? null : "repositoryUnavailable"
}
