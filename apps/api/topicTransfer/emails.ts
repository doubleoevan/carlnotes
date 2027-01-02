// the two emails of a Topic Transfer: the offer to the recipient, and the notice to the former owner

import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import { toInvitePath, toTopicPath } from "@carlnotes/contracts/seo"
import { toCountLabel } from "@carlnotes/contracts/text"
import { loadUserEmail } from "@carlnotes/db/inviteFilters"
import { sendAccountEmail, sendEmail } from "@carlnotes/emails/email"
import {
	renderTransferAcceptedEmail,
	renderTransferAcceptedEmailText,
	toTransferAcceptedSubject,
} from "@carlnotes/emails/transfer-accepted-email"
import {
	type OfferedRepositorySummary,
	renderTransferOfferEmail,
	renderTransferOfferEmailText,
	toTransferOfferSubject,
} from "@carlnotes/emails/transfer-offer-email"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import { readInspectionReportCard } from "../inspection/inspectionReportCardRead"
import { loadUsername } from "../usernames"
import { readOfferedRepositoryVisibility } from "./offeredRepositoryAccess"
import { loadTransferOffer, type TransferOffer } from "./transferOfferRows"

/**
 * Sends the email of an offer in one attempt, because the sender waits.
 * Returns false if the email could not be sent.
 */
export async function sendTransferOfferEmail({
	offerToken,
	recipientEmail,
}: {
	offerToken: string
	recipientEmail: string
}): Promise<boolean> {
	// without an app url the email has no page to open
	const appUrl = appBaseUrl()
	const transferOffer = await loadTransferOffer(offerToken)
	if (!appUrl || !transferOffer) {
		return false
	}

	// name the repository only if GitHub shows it to everybody, because an email can be forwarded
	const isPublicRepository = (await readOfferedRepositoryVisibility(transferOffer.offeredRepository)) === "public"
	const emailProps = {
		senderUsername: transferOffer.senderUsername,
		offeredRepository: isPublicRepository ? await toOfferedRepositorySummary(transferOffer) : null,
		recipientEmail,
		offerExpiresAt: transferOffer.expiresAt,
		offerUrl: `${appUrl}${toInvitePath(offerToken)}?src=transfer-email`,
		appUrl,
	}
	return sendEmail({
		to: recipientEmail,
		subject: toTransferOfferSubject(emailProps),
		emailContent: await renderTransferOfferEmail(emailProps),
		plainTextContent: await renderTransferOfferEmailText(emailProps),
		emailKind: "topic-transfer",
	})
}

/**
 * Tells the former owner who took the Inspections over, and which Inspections stay open to the former owner.
 */
export async function sendTransferAcceptedEmail({
	transferOffer,
	recipientUserId,
	keptOpenTopics,
}: {
	transferOffer: TransferOffer
	recipientUserId: string
	// the Inspections that stay open to the former owner
	keptOpenTopics: TransferOffer["offeredTopics"]
}): Promise<void> {
	// an account that closed in the meantime gets no email, and without an app url there is no page to open
	const appUrl = appBaseUrl()
	const formerOwnerEmail = await loadUserEmail(transferOffer.senderUserId)
	const recipientUsername = await loadUsername(recipientUserId)
	if (!appUrl || !formerOwnerEmail || !recipientUsername) {
		return
	}

	// name the repository only if GitHub shows it to everybody, and link the first Inspection that stays open
	const isPublicRepository = (await readOfferedRepositoryVisibility(transferOffer.offeredRepository)) === "public"
	const [firstKeptOpenTopic] = keptOpenTopics
	const emailProps = {
		recipientUsername,
		repositoryName: isPublicRepository ? transferOffer.offeredRepository.repositoryName : null,
		keptOpenInspectionKindNames: keptOpenTopics.map(({ inspectionKind }) => INSPECTION_KIND_NAMES[inspectionKind]),
		inspectionOrActivityUrl: firstKeptOpenTopic
			? `${appUrl}${toTopicPath({ id: firstKeptOpenTopic.topicId, name: firstKeptOpenTopic.topicName })}`
			: `${appUrl}/activity`,
		appUrl,
	}
	await sendAccountEmail({
		to: formerOwnerEmail.email,
		subject: toTransferAcceptedSubject(emailProps),
		emailContent: await renderTransferAcceptedEmail(emailProps),
		plainTextContent: await renderTransferAcceptedEmailText(emailProps),
		emailKind: "topic-transfer",
	})
}

// the repository's name with the grade of each offered Inspection but Security.
// Security's grade shows only after the recipient has signed in
async function toOfferedRepositorySummary({
	offeredRepository: { repositoryName },
	offeredTopics,
}: TransferOffer): Promise<OfferedRepositorySummary> {
	const gradedTopics = offeredTopics.filter(({ inspectionKind }) => inspectionKind !== "security")
	const inspectionReportCards = await Promise.all(
		gradedTopics.map(async ({ topicId, inspectionKind }) => ({
			inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
			reportCard: await readInspectionReportCard(topicId),
		})),
	)
	return {
		repositoryName,
		inspectionGrades: inspectionReportCards.flatMap(({ inspectionKindName, reportCard }) =>
			reportCard
				? [
						{
							inspectionKindName,
							gradeText:
								reportCard.score === null
									? toCountLabel(reportCard.openCount, "open issue")
									: toInspectionScoreText(reportCard.score),
						},
					]
				: [],
		),
		hasSecurityInspection: gradedTopics.length < offeredTopics.length,
	}
}
