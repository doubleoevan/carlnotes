// the texts of the transfer modal: its fixed words, its lines about an offer, and the reasons of a refusal
import type { InspectionKind, UnknownCase } from "@carlnotes/contracts/enums"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import { toNameListText } from "@carlnotes/contracts/text"
import { toUtcDateText } from "@carlnotes/contracts/time"
import {
	DAILY_TRANSFER_OFFER_LIMIT,
	type OfferableTopic,
	type SentTransferOffer,
	type TransferOfferRefusal,
	toTransferOfferExpiresAt,
} from "@carlnotes/contracts/topicTransfers"

// the modal's fixed words
export const TOPIC_TRANSFER_COPY = {
	title: "Transfer inspection",
	recipientLabel: "New owner",
	recipientPlaceholder: "find by username or email…",
	inspectionsLabel: "Inspections",
	securityFindingsLine: "The new owner will see its findings.",
	whatMovesLine: "The page moves with its reports, findings and history.",
	whatStaysLine: "What you paid, your keys, your chats and your notes stay with you.",
	unfinishedInspectionLine: "This inspection needs a finished report before you can offer it.",
	sendOfferAction: "Send offer",
	sendingOfferAction: "Sending…",
	withdrawOfferAction: "Withdraw",
	loadFailedLine: "Carl couldn't load this. Try again.",
	tryAgainAction: "Try again",
} as const

/**
 * The sentence that tells the sender why an offer was refused, for each reason.
 */
export const TRANSFER_OFFER_REFUSAL_LINES: Record<TransferOfferRefusal | UnknownCase, string> = {
	limited: `You made ${DAILY_TRANSFER_OFFER_LIMIT} offers today. Try again tomorrow.`,
	notAccepting: "That person is not accepting invites from you. Nothing was sent.",
	unknownPerson: "Carl doesn't know that person. Nothing was sent.",
	changed: "One of these inspections changed in the meantime. Check the list and try again.",
	emailFailed: "The email didn't go out, so nothing was offered. Try again.",
	unknown: "That didn't go through. Try again.",
}

/**
 * Returns the name of an Inspection's kind, or a plain word for a kind that this version of the app doesn't know.
 */
export function toInspectionKindName(inspectionKind: InspectionKind | UnknownCase): string {
	return inspectionKind === "unknown" ? "Inspection" : INSPECTION_KIND_NAMES[inspectionKind]
}

/**
 * Returns the names of several Inspections' kinds as one text, which is empty without an Inspection.
 */
export function toInspectionKindNamesText(inspections: Pick<OfferableTopic, "inspectionKind">[]): string {
	return toNameListText(inspections.map(({ inspectionKind }) => toInspectionKindName(inspectionKind)))
}

/**
 * Returns the lines of a new offer: what moves and stays, who can still read the Inspections, and the end dates.
 */
export function toTransferOfferLines(pickedTopics: OfferableTopic[], offeredAt: Date): string[] {
	// the Inspections that their earlier readers keep and lose
	const keptOpenInspectionNamesText = toInspectionKindNamesText(
		pickedTopics.filter((pickedTopic) => pickedTopic.isKeptOpen),
	)
	const closedInspectionNamesText = toInspectionKindNamesText(
		pickedTopics.filter((pickedTopic) => !pickedTopic.isKeptOpen),
	)

	// the end dates of the full reads that still count, and the Inspections whose full read is too old
	const fullReadEndDates = pickedTopics.flatMap(({ fullReadExpiresAt }) => fullReadExpiresAt ?? [])
	const expiredReadInspectionNamesText = toInspectionKindNamesText(
		pickedTopics.filter((pickedTopic) => !pickedTopic.fullReadExpiresAt),
	)
	return [
		TOPIC_TRANSFER_COPY.whatMovesLine,
		TOPIC_TRANSFER_COPY.whatStaysLine,
		...(keptOpenInspectionNamesText ? [`You and the followers can still read ${keptOpenInspectionNamesText}.`] : []),
		...(closedInspectionNamesText ? [`You and the followers can no longer open ${closedInspectionNamesText}.`] : []),
		...toFullReadLines(fullReadEndDates),
		...(expiredReadInspectionNamesText
			? [`The last full read of ${expiredReadInspectionNamesText} is too old, so the next inspection reads everything.`]
			: []),
		toOfferEndLine(toTransferOfferExpiresAt(fullReadEndDates, offeredAt)),
	]
}

/**
 * Returns the lines of an open offer: the recipient, the Inspections, an email address to verify, and the end date.
 */
export function toOpenOfferLines({
	offeredTopics,
	recipient,
	recipientEmail,
	offerExpiresAt,
}: SentTransferOffer): string[] {
	return [
		`Offered to ${recipient?.username ?? recipientEmail}.`,
		toInspectionKindNamesText(offeredTopics),
		...(recipient && recipientEmail ? [`${recipient.username} has to verify ${recipientEmail} first.`] : []),
		toOfferEndLine(new Date(offerExpiresAt)),
	]
}

// returns the line that says until when the full reads count
// full reads that end on different days count at least until the first end date
function toFullReadLines(fullReadEndDates: string[]): string[] {
	// the mobile app's JavaScript engine has no toSorted
	const fullReadEndDateTexts = [...fullReadEndDates]
		.sort()
		.map((fullReadEndDate) => toUtcDateText(new Date(fullReadEndDate)))
	const [firstFullReadEndDateText] = fullReadEndDateTexts
	if (!firstFullReadEndDateText) {
		return []
	}

	// name the end date that every full read shares, or the first of several
	return new Set(fullReadEndDateTexts).size === 1
		? [`The first full read counts until ${firstFullReadEndDateText}.`]
		: [`The first full reads count at least until ${firstFullReadEndDateText}.`]
}

// returns the line with an offer's end date
function toOfferEndLine(offerEndDate: Date): string {
	return `The offer ends on ${toUtcDateText(offerEndDate)}.`
}
