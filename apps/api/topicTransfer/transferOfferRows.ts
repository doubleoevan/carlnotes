// the stored rows of an offer, read and ended by its token, and its Topics after a takeover.
// an offer has one row for each offered Topic, and every row names the same people and the same end date

import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import type { TransferOfferOutcome, TransferPageReader, TransferPageTopic } from "@carlnotes/contracts/topicTransfers"
import { type DbTransaction, db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { loadUserEmail } from "@carlnotes/db/inviteFilters"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { users } from "@carlnotes/db/schema/users"
import { isOpenTransferOffer } from "@carlnotes/db/topicTransfers"
import { and, desc, eq, inArray, type SQL } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { loadPrivateInspectionNames } from "../inspection/inspectionTopicNames"
import { isInviteRecipient } from "../invite/receivedInvites"

// an offer with its Inspections.
// the offer includes the real name of a private repository, so check what a person may see before returning the name
export type TransferOffer = {
	token: string
	senderUserId: string
	senderUsername: string
	// the recipient's account, and the address that the recipient has to verify before the offer is theirs
	recipientUserId: string | null
	recipientUsername: string | null
	recipientEmail: string | null
	// when the recipient first opened the page
	recipientSeenAt: Date | null
	// who owns the first offered Inspection now
	currentOwnerId: string
	expiresAt: Date
	// how the offer ended, null while it is open
	outcome: TransferOfferOutcome | null
	offeredRepository: { githubRepositoryId: number; repositoryName: string; repositoryVisibility: string }
	// the offered Inspections in the order of their kinds
	offeredTopics: { topicId: string; topicName: string; inspectionKind: InspectionKind }[]
}

/**
 * Returns the offer with a token, or null if no such offer exists or none of its Topics is left.
 */
export async function loadTransferOffer(offerToken: string): Promise<TransferOffer | null> {
	const [transferOffer] = await loadTransferOffers(eq(topicTransferOffers.token, offerToken))
	return transferOffer ?? null
}

/**
 * Returns the offers that match a filter, newest first.
 * The filter has to match every row of an offer, because a missed row leaves out its Topic.
 */
export async function loadTransferOffers(offerFilter: SQL | undefined): Promise<TransferOffer[]> {
	const recipientUsers = alias(users, "transfer_recipients")
	const offerRows = await db
		.select({
			token: topicTransferOffers.token,
			senderUserId: topicTransferOffers.senderUserId,
			senderUsername: users.username,
			recipientUserId: topicTransferOffers.recipientUserId,
			recipientUsername: recipientUsers.username,
			recipientEmail: topicTransferOffers.recipientEmail,
			recipientSeenAt: topicTransferOffers.recipientSeenAt,
			expiresAt: topicTransferOffers.expiresAt,
			outcome: topicTransferOffers.outcome,
			topicId: topics.id,
			topicName: topics.name,
			ownerId: topics.ownerId,
			inspectionKind: inspectionRepositories.inspectionKind,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
		})
		.from(topicTransferOffers)
		.innerJoin(users, eq(users.id, topicTransferOffers.senderUserId))
		.innerJoin(topics, eq(topics.id, topicTransferOffers.topicId))
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topicTransferOffers.topicId))
		.leftJoin(recipientUsers, eq(recipientUsers.id, topicTransferOffers.recipientUserId))
		.where(offerFilter)
		.orderBy(desc(topicTransferOffers.offeredAt))

	// take the people, the repository and the end date from the first row, because all rows of an offer share them
	return [...Map.groupBy(offerRows, ({ token }) => token).values()].flatMap((rowsOfOffer) => {
		const [offerRow] = rowsOfOffer
		if (!offerRow) {
			return []
		}
		const { githubRepositoryId, githubOwner, githubName, repositoryVisibility } = offerRow
		return {
			token: offerRow.token,
			senderUserId: offerRow.senderUserId,
			senderUsername: offerRow.senderUsername,
			recipientUserId: offerRow.recipientUserId,
			recipientUsername: offerRow.recipientUsername,
			recipientEmail: offerRow.recipientEmail,
			recipientSeenAt: offerRow.recipientSeenAt,
			currentOwnerId: offerRow.ownerId,
			expiresAt: offerRow.expiresAt,
			outcome: toTransferOutcome(offerRow),
			offeredRepository: { githubRepositoryId, repositoryName: `${githubOwner}/${githubName}`, repositoryVisibility },
			offeredTopics: toSortedByInspectionKind(rowsOfOffer).map(({ topicId, topicName, inspectionKind }) => ({
				topicId,
				topicName,
				inspectionKind,
			})),
		}
	})
}

/**
 * Returns the given Topics that a person owns, with the names that an owner sees, in the order of their kinds.
 */
export async function loadTransferTopics({
	ownerId,
	topicIds,
}: {
	ownerId: string
	topicIds: string[]
}): Promise<TransferPageTopic[]> {
	const topicRows = await db
		.select({
			id: topics.id,
			name: topics.name,
			visibility: topics.visibility,
			topicKind: topics.topicKind,
			inspectionKind: inspectionRepositories.inspectionKind,
		})
		.from(topics)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topics.id))
		.where(and(eq(topics.ownerId, ownerId), inArray(topics.id, topicIds)))

	// replace the neutral name that a private Inspection is stored under
	const privateNameByTopicId = await loadPrivateInspectionNames(topicRows)
	return toSortedByInspectionKind(topicRows).map(({ id, name, inspectionKind }) => ({
		topicId: id,
		topicName: privateNameByTopicId.get(id) ?? name,
		inspectionKind,
	}))
}

/**
 * Returns who opens an offer's page: a visitor, the sender, the recipient or another account.
 * An account with the offered address stays unverified until the person verifies the address.
 */
export async function readTransferPageReader(
	{
		senderUserId,
		recipientUserId,
		recipientEmail,
	}: Pick<TransferOffer, "senderUserId" | "recipientUserId" | "recipientEmail">,
	userId: string | null,
): Promise<TransferPageReader> {
	// treat a session without an account as a visitor
	const userEmail = userId ? await loadUserEmail(userId) : undefined
	if (!userId || !userEmail) {
		return "visitor"
	}
	if (userId === senderUserId) {
		return "sender"
	}

	// check for the recipient the way an invite does
	if (isInviteRecipient({ invitedUserId: recipientUserId, email: recipientEmail }, { id: userId, ...userEmail })) {
		return "recipient"
	}
	return recipientEmail === userEmail.email ? "unverifiedUser" : "otherUser"
}

/**
 * Ends an open offer. Returns false if the offer had already ended.
 */
export async function endTransferOffer({
	offerToken,
	offerOutcome,
	recipientUserId,
}: {
	offerToken: string
	offerOutcome: Extract<TransferOfferOutcome, "declined" | "withdrawn">
	// the account that declined, because an offer to an email address has no account yet
	recipientUserId?: string
}): Promise<boolean> {
	return db.transaction(async (transaction) => {
		// lock the rows in the order that every other writer uses
		await lockTransferOffers(transaction, eq(topicTransferOffers.token, offerToken))

		// end only an offer that is still open
		const endedOfferRows = await transaction
			.update(topicTransferOffers)
			.set({ endedAt: new Date(), outcome: offerOutcome, recipientUserId })
			.where(and(eq(topicTransferOffers.token, offerToken), isOpenTransferOffer()))
			.returning({ id: topicTransferOffers.id })
		return endedOfferRows.length > 0
	})
}

/**
 * Locks the stored rows that a filter keeps, in the order of their ids, and returns how each one ended and when it runs
 * out. Two writers of one offer never wait for each other this way. A writer that also locks the offered Topics locks
 * them before the offer, because the deletion of a Topic does the same.
 */
export async function lockTransferOffers(
	transaction: DbTransaction,
	offerFilter: SQL | undefined,
): Promise<Pick<typeof topicTransferOffers.$inferSelect, "outcome" | "expiresAt">[]> {
	return transaction
		.select({ outcome: topicTransferOffers.outcome, expiresAt: topicTransferOffers.expiresAt })
		.from(topicTransferOffers)
		.where(offerFilter)
		.orderBy(topicTransferOffers.id)
		.for("update")
}

/**
 * Returns how an offer ended, or null while the offer is open.
 * An offer past its end date counts as expired, because no job marks it.
 */
export function toTransferOutcome(
	offerRow: Pick<typeof topicTransferOffers.$inferSelect, "outcome" | "expiresAt">,
): TransferOfferOutcome | null {
	return offerRow.outcome ?? (offerRow.expiresAt <= new Date() ? "expired" : null)
}

/**
 * Returns the given Inspections in the order of their kinds.
 */
export function toSortedByInspectionKind<InspectionRow extends { inspectionKind: InspectionKind }>(
	inspectionRows: InspectionRow[],
): InspectionRow[] {
	return inspectionRows.toSorted(
		(firstInspectionRow, secondInspectionRow) =>
			inspectionKinds.indexOf(firstInspectionRow.inspectionKind) -
			inspectionKinds.indexOf(secondInspectionRow.inspectionKind),
	)
}
