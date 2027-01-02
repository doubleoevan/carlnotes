// the offers of Inspections to one recipient: what an owner can offer, a new offer and its withdrawal

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	DAILY_TRANSFER_OFFER_LIMIT,
	isInspectionOpenAfterTransfer,
	OFFER_TOKEN_PREFIX,
	type SentTransferOffer,
	type TopicTransferResponse,
	type TransferOfferPayload,
	type TransferOfferRefusal,
	toTransferOfferExpiresAt,
} from "@carlnotes/contracts/topicTransfers"
import { type DbHandle, db, isUniqueViolation } from "@carlnotes/db"
import { hasUserBlockBetween } from "@carlnotes/db/contentFilters"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { lockTopics } from "@carlnotes/db/personalSourcesLocks"
import { startOfUtcDay } from "@carlnotes/db/quotas"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { users } from "@carlnotes/db/schema/users"
import { isOpenTransferOffer } from "@carlnotes/db/topicTransfers"
import { FULL_READ_LIFETIME_MS } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { reportError } from "@carlnotes/server/monitoring"
import { and, countDistinct, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toProfileIdentity } from "../avatars"
import { isConnected } from "../connections"
import { isInviteRejected } from "../invite/userInvites"
import { sendTransferOfferEmail } from "./emails"
import { endTransferOffer, lockTransferOffers, toSortedByInspectionKind } from "./transferOfferRows"

// an Inspection of the repository, with the facts that decide whether its owner can offer it now
type OwnedInspection = {
	topicId: string
	inspectionKind: InspectionKind
	repositoryName: string
	hasFinishedReport: boolean
	// when the last full read gets too old, null if the next Inspection reads everything anyway
	fullReadExpiresAt: string | null
	// whether the Inspection stays open to its earlier readers after a takeover
	isKeptOpen: boolean
	hasOpenOffer: boolean
}

// the recipient of an offer, with the address that the offer's email goes to.
// emailToVerify is the address that the recipient has to verify first, null if the address is verified
type TransferRecipient = { userId: string | null; email: string; emailToVerify: string | null }

/**
 * Returns what the transfer modal shows to an Inspection's owner.
 * The modal shows the repository's name, the Inspections that can be offered now and the open offers.
 */
export async function readTopicTransfer({
	senderUserId,
	topicId,
}: {
	senderUserId: string
	topicId: string
}): Promise<TopicTransferResponse> {
	const ownedInspections = await loadOwnedInspections({ ownerId: senderUserId, topicId })
	return {
		repositoryName: ownedInspections[0]?.repositoryName ?? "",
		offerableTopics: ownedInspections
			.filter(isOfferableInspection)
			.map(({ topicId: offerableTopicId, inspectionKind, fullReadExpiresAt, isKeptOpen }) => ({
				topicId: offerableTopicId,
				inspectionKind,
				fullReadExpiresAt,
				isKeptOpen,
			})),
		openOffers: await loadOpenOffers(ownedInspections.map((ownedInspection) => ownedInspection.topicId)),
	}
}

/**
 * Offers the picked Inspections of one repository to one person by email. Returns null, or why there is no offer.
 * An offer whose email can't be sent ends at once.
 */
export async function createTransferOffer({
	senderUserId,
	topicId,
	offerPayload: { topicIds: pickedTopicIds, recipient },
}: {
	senderUserId: string
	topicId: string
	offerPayload: TransferOfferPayload
}): Promise<TransferOfferRefusal | null> {
	// find the recipient before the offer's rows are locked
	const transferRecipient = await findTransferRecipient(recipient, senderUserId)
	if (typeof transferRecipient === "string") {
		return transferRecipient
	}

	// write the offer, or return why it can't be made
	const offerToken = `${OFFER_TOKEN_PREFIX}${crypto.randomUUID()}`
	const offerRefusal = await saveTransferOffer({ offerToken, senderUserId, topicId, pickedTopicIds, transferRecipient })
	if (offerRefusal) {
		return offerRefusal
	}

	// end the offer if its email can't be sent, because a person without an account has no other way to the offer. a step
	// before the send can fail too, such as a report card that can't be read
	const isEmailSent = await sendTransferOfferEmail({ offerToken, recipientEmail: transferRecipient.email }).catch(
		(error: unknown) => {
			reportError(error, "email", { emailKind: "topic-transfer" })
			return false
		},
	)
	if (!isEmailSent) {
		await endTransferOffer({ offerToken, offerOutcome: "withdrawn" })
		return "emailFailed"
	}
	return null
}

/**
 * Withdraws the open offer of a Topic with all its Inspections. Returns false if the Topic had no open offer.
 */
export async function withdrawTransferOffer({
	senderUserId,
	topicId,
}: {
	senderUserId: string
	topicId: string
}): Promise<boolean> {
	// find the offer by this Topic, because a withdrawal ends the offer for all its Topics
	const [openOfferRow] = await db
		.select({ token: topicTransferOffers.token })
		.from(topicTransferOffers)
		.where(
			and(
				eq(topicTransferOffers.topicId, topicId),
				eq(topicTransferOffers.senderUserId, senderUserId),
				isOpenTransferOffer(),
			),
		)
	return openOfferRow ? endTransferOffer({ offerToken: openOfferRow.token, offerOutcome: "withdrawn" }) : false
}

// whether an Inspection can be offered now, because it has a finished report and no open offer
function isOfferableInspection({ hasFinishedReport, hasOpenOffer }: OwnedInspection): boolean {
	return hasFinishedReport && !hasOpenOffer
}

// the owner's Inspections of the repository that a Topic inspects, in the order of their kinds
async function loadOwnedInspections({
	ownerId,
	topicId,
	handle = db,
}: {
	ownerId: string
	topicId: string
	handle?: DbHandle
}): Promise<OwnedInspection[]> {
	// the Topics that inspect the same repository for the same owner
	const openedRepository = alias(inspectionRepositories, "opened_repository")
	const repositoryRows = await handle
		.select({
			topicId: topics.id,
			inspectionKind: inspectionRepositories.inspectionKind,
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			hasReadBaseline: authorizedRepositoryColumns.hasReadBaseline,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
		})
		.from(inspectionRepositories)
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(
			and(
				eq(topics.ownerId, ownerId),
				eq(inspectionRepositories.ownerId, ownerId),
				inArray(
					inspectionRepositories.githubRepositoryId,
					handle
						.select({ githubRepositoryId: openedRepository.githubRepositoryId })
						.from(openedRepository)
						.where(eq(openedRepository.topicId, topicId)),
				),
			),
		)
	const ownedTopicIds = repositoryRows.map((repositoryRow) => repositoryRow.topicId)

	// the finished reports, with the start of each Topic's last full read
	const reportRows = await handle
		.select({
			topicId: inspections.topicId,
			lastFullReadAt:
				sql<Date | null>`max(${inspections.startedAt}) filter (where ${inspections.readMode} = 'full')`.mapWith(
					inspections.startedAt,
				),
		})
		.from(inspections)
		.where(
			and(
				inArray(inspections.topicId, ownedTopicIds),
				eq(inspections.status, "succeeded"),
				isNotNull(inspections.reportCard),
			),
		)
		.groupBy(inspections.topicId)
	const reportRowByTopicId = new Map(reportRows.map((reportRow) => [reportRow.topicId, reportRow]))

	// the Topics with an open offer
	const openOfferRows = await handle
		.select({ topicId: topicTransferOffers.topicId })
		.from(topicTransferOffers)
		.where(and(inArray(topicTransferOffers.topicId, ownedTopicIds), isOpenTransferOffer()))
	const offeredTopicIds = new Set(openOfferRows.map((openOfferRow) => openOfferRow.topicId))

	// without the files of the last full read the next Inspection reads everything, however recent that read is
	return toSortedByInspectionKind(repositoryRows).map((repositoryRow) => ({
		topicId: repositoryRow.topicId,
		inspectionKind: repositoryRow.inspectionKind,
		repositoryName: `${repositoryRow.githubOwner}/${repositoryRow.githubName}`,
		hasFinishedReport: reportRowByTopicId.has(repositoryRow.topicId),
		fullReadExpiresAt: repositoryRow.hasReadBaseline
			? toFullReadExpiresAt(reportRowByTopicId.get(repositoryRow.topicId)?.lastFullReadAt ?? null)
			: null,
		isKeptOpen: isInspectionOpenAfterTransfer(repositoryRow),
		hasOpenOffer: offeredTopicIds.has(repositoryRow.topicId),
	}))
}

// when a full read gets too old, null if it already is
function toFullReadExpiresAt(lastFullReadAt: Date | null): string | null {
	const fullReadExpiresAtMs = lastFullReadAt ? lastFullReadAt.getTime() + FULL_READ_LIFETIME_MS : 0
	return fullReadExpiresAtMs > Date.now() ? new Date(fullReadExpiresAtMs).toISOString() : null
}

// the recipient that the sender picked, or why this person can't get an offer.
// an email address without an account can get an offer
async function findTransferRecipient(
	pickedRecipient: TransferOfferPayload["recipient"],
	senderUserId: string,
): Promise<TransferRecipient | TransferOfferRefusal> {
	const [recipientAccount] = await db
		.select({
			userId: users.id,
			email: users.email,
			isEmailVerified: users.emailVerified,
			inviteAccess: users.inviteAccess,
			closingAt: users.closingAt,
			adminBlockedAt: users.adminBlockedAt,
		})
		.from(users)
		.where("userId" in pickedRecipient ? eq(users.id, pickedRecipient.userId) : eq(users.email, pickedRecipient.email))
	if (!recipientAccount) {
		return "email" in pickedRecipient
			? { userId: null, email: pickedRecipient.email, emailToVerify: pickedRecipient.email }
			: "unknownPerson"
	}

	// refuse an offer to the sender's own account
	const { userId, email, isEmailVerified } = recipientAccount
	if (userId === senderUserId) {
		return "unknownPerson"
	}

	// the recipient's own setting for invites counts for an offer too, and so does a block between the two people
	const isOfferRefused =
		!!recipientAccount.closingAt ||
		!!recipientAccount.adminBlockedAt ||
		isInviteRejected(recipientAccount.inviteAccess, await isConnected(senderUserId, userId)) ||
		(await hasUserBlockBetween({ userId: senderUserId, otherUserId: userId }))
	return isOfferRefused ? "notAccepting" : { userId, email, emailToVerify: isEmailVerified ? null : email }
}

// write one row for each picked Inspection, or return why the offer can't be made
async function saveTransferOffer({
	offerToken,
	senderUserId,
	topicId,
	pickedTopicIds,
	transferRecipient,
}: {
	offerToken: string
	senderUserId: string
	topicId: string
	pickedTopicIds: string[]
	transferRecipient: TransferRecipient
}): Promise<TransferOfferRefusal | null> {
	// another offer of the same Topic at the same moment fails on the unique index
	try {
		return await db.transaction(async (transaction) => {
			// lock the sender, so that two offers at once can't pass the day's limit together
			await transaction.select({ id: users.id }).from(users).where(eq(users.id, senderUserId)).for("no key update")
			if ((await countOffersToday(senderUserId, transaction)) >= DAILY_TRANSFER_OFFER_LIMIT) {
				return "limited"
			}

			// lock the picked Topics, so that a deletion or another offer of them waits for this one
			await lockTopics(transaction, pickedTopicIds)

			// end each offer that ran out, because its row still blocks the Topic in the unique index
			const isExpiredOffer = and(
				inArray(topicTransferOffers.topicId, pickedTopicIds),
				isNull(topicTransferOffers.endedAt),
				lte(topicTransferOffers.expiresAt, new Date()),
			)
			await lockTransferOffers(transaction, isExpiredOffer)
			await transaction
				.update(topicTransferOffers)
				.set({ endedAt: sql`${topicTransferOffers.expiresAt}`, outcome: "expired" })
				.where(isExpiredOffer)

			// check that the sender can still offer each picked Topic
			const pickedInspections = (
				await loadOwnedInspections({ ownerId: senderUserId, topicId, handle: transaction })
			).filter(
				(ownedInspection) => isOfferableInspection(ownedInspection) && pickedTopicIds.includes(ownedInspection.topicId),
			)
			if (pickedInspections.length !== new Set(pickedTopicIds).size) {
				return "changed"
			}

			// give every picked Topic the same end date
			const offeredAt = new Date()
			const expiresAt = toTransferOfferExpiresAt(
				pickedInspections.map((pickedInspection) => pickedInspection.fullReadExpiresAt),
				offeredAt,
			)

			// write the rows with one token
			await transaction.insert(topicTransferOffers).values(
				pickedInspections.map((pickedInspection) => ({
					token: offerToken,
					topicId: pickedInspection.topicId,
					senderUserId,
					recipientUserId: transferRecipient.userId,
					recipientEmail: transferRecipient.emailToVerify,
					offeredAt,
					expiresAt,
				})),
			)
			return null
		})
	} catch (error) {
		// another offer of the same Topic was faster
		if (isUniqueViolation(error)) {
			return "changed"
		}
		throw error
	}
}

// how many offers a sender has made since UTC midnight. an offer counts once for all its Topics
async function countOffersToday(senderUserId: string, handle: DbHandle): Promise<number> {
	const [offerCountRow] = await handle
		.select({ offerCount: countDistinct(topicTransferOffers.token) })
		.from(topicTransferOffers)
		.where(
			and(
				eq(topicTransferOffers.senderUserId, senderUserId),
				gte(topicTransferOffers.offeredAt, startOfUtcDay(new Date())),
			),
		)
	return offerCountRow?.offerCount ?? 0
}

// the open offers of an owner's Inspections, each with its recipient
async function loadOpenOffers(ownedTopicIds: string[]): Promise<SentTransferOffer[]> {
	const offerRows = await db
		.select({
			token: topicTransferOffers.token,
			topicId: topicTransferOffers.topicId,
			inspectionKind: inspectionRepositories.inspectionKind,
			recipientEmail: topicTransferOffers.recipientEmail,
			expiresAt: topicTransferOffers.expiresAt,
			recipient: {
				userId: users.id,
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
			},
		})
		.from(topicTransferOffers)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topicTransferOffers.topicId))
		.leftJoin(users, eq(users.id, topicTransferOffers.recipientUserId))
		.where(and(inArray(topicTransferOffers.topicId, ownedTopicIds), isOpenTransferOffer()))
		.orderBy(topicTransferOffers.offeredAt)

	// every row of an offer names the same recipient and the same end date
	return [...Map.groupBy(offerRows, (offerRow) => offerRow.token).values()].flatMap(
		([firstOfferRow, ...otherOfferRows]) =>
			firstOfferRow
				? [
						{
							offeredTopics: toSortedByInspectionKind([firstOfferRow, ...otherOfferRows]).map(
								({ topicId, inspectionKind }) => ({
									topicId,
									inspectionKind,
								}),
							),
							recipient: toProfileIdentity(firstOfferRow.recipient),
							recipientEmail: firstOfferRow.recipientEmail,
							offerExpiresAt: firstOfferRow.expiresAt.toISOString(),
						},
					]
				: [],
	)
}
