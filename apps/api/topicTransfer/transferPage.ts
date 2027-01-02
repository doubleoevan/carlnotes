// the takeover page of an offer as the person who asks may see it.
// the response leaves out what this person may not see, so no client has to hide anything

import {
	actionableInspectionFindingStatuses,
	toInspectionIssues,
	toInspectionIssueTitle,
} from "@carlnotes/contracts/inspectionFindings"
import {
	isInspectionOpenAfterTransfer,
	type OfferedInspection,
	TRANSFER_PAGE_ISSUE_COUNT,
	type TransferPageResponse,
	type TransferRepositoryAccess,
} from "@carlnotes/contracts/topicTransfers"
import { db } from "@carlnotes/db"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { and, eq, isNull } from "drizzle-orm"
import { readInspectionFindings } from "../inspection/inspectionFindingsRead"
import { readInspectionReportCard, visibleReportCard } from "../inspection/inspectionReportCardRead"
import { readOfferedRepositoryVisibility, readRecipientRepositoryAccess } from "./offeredRepositoryAccess"
import {
	loadTransferOffer,
	loadTransferTopics,
	lockTransferOffers,
	readTransferPageReader,
	type TransferOffer,
} from "./transferOfferRows"

/**
 * Returns an offer's page for the person who asks, or null if no such offer exists.
 */
export async function readTransferPage({
	offerToken,
	userId,
}: {
	offerToken: string
	userId: string | null
}): Promise<TransferPageResponse | null> {
	// load the offer, and find out who asks
	const transferOffer = await loadTransferOffer(offerToken)
	if (!transferOffer) {
		return null
	}
	const pageReader = await readTransferPageReader(transferOffer, userId)
	const transferPageFields = {
		offerOutcome: transferOffer.outcome,
		senderUsername: transferOffer.senderUsername,
		offerExpiresAt: transferOffer.expiresAt.toISOString(),
		pageReader,
	}

	// before the takeover the sender opens the Inspections from this page, and after it the new owner does
	const topicIds = transferOffer.offeredTopics.map(({ topicId }) => topicId)
	const ownTopics = userId ? await loadTransferTopics({ ownerId: userId, topicIds }) : []

	// name nothing of an ended offer, and mark its outcome as seen by the sender
	if (transferOffer.outcome) {
		if (pageReader === "sender") {
			await markOfferSeen(offerToken, "senderSeenAt")
		}
		return {
			...transferPageFields,
			repositoryAccess: "private",
			repositoryName: null,
			offeredInspections: [],
			ownTopics,
		}
	}

	// mark the offer as seen by the recipient, so that it no longer counts as new
	const recipientUserId = pageReader === "recipient" ? userId : null
	if (recipientUserId && !transferOffer.recipientSeenAt) {
		await markOfferSeen(offerToken, "recipientSeenAt")
	}

	// name the repository only if this person can see it on GitHub
	const { repositoryAccess, repositoryVisibility } = await readRepositoryAccess(transferOffer, recipientUserId)
	const isRepositoryVisible = repositoryAccess === "visible"
	return {
		...transferPageFields,
		repositoryAccess,
		repositoryName: isRepositoryVisible ? transferOffer.offeredRepository.repositoryName : null,
		offeredInspections: isRepositoryVisible
			? await readOfferedInspections({ transferOffer, repositoryVisibility, recipientUserId })
			: [],
		ownTopics,
	}
}

// whether the page may name the repository, with the repository's visibility on GitHub.
// the recipient proves their own access, and everybody else sees only a public repository
async function readRepositoryAccess(
	{ offeredRepository }: TransferOffer,
	recipientUserId: string | null,
): Promise<{ repositoryAccess: TransferRepositoryAccess; repositoryVisibility: string }> {
	if (recipientUserId) {
		return {
			repositoryVisibility: "private",
			...(await readRecipientRepositoryAccess({ recipientUserId, offeredRepository })),
		}
	}
	const githubVisibility = await readOfferedRepositoryVisibility(offeredRepository)
	return {
		repositoryAccess: githubVisibility === "public" ? "visible" : githubVisibility,
		repositoryVisibility: githubVisibility,
	}
}

// every offered Inspection with its report card.
// only the recipient gets Security's grade and the first open issues
function readOfferedInspections({
	transferOffer: { offeredTopics },
	repositoryVisibility,
	recipientUserId,
}: {
	transferOffer: TransferOffer
	repositoryVisibility: string
	recipientUserId: string | null
}): Promise<OfferedInspection[]> {
	return Promise.all(
		offeredTopics.map(async ({ topicId, inspectionKind }): Promise<OfferedInspection> => {
			// return no report card of Security to anybody but the recipient
			const isKeptOpen = isInspectionOpenAfterTransfer({ inspectionKind, repositoryVisibility })
			if (!recipientUserId && inspectionKind === "security") {
				return { inspectionKind, isKeptOpen, reportCard: null }
			}

			// return the report card, with the first issues only for the recipient
			const reportCard = await readInspectionReportCard(topicId)
			return {
				inspectionKind,
				isKeptOpen,
				reportCard: reportCard && visibleReportCard(reportCard, recipientUserId !== null),
				...(recipientUserId ? { issues: await readFirstIssues({ topicId, inspectionKind, recipientUserId }) } : {}),
			}
		}),
	)
}

// the titles of an Inspection's first open issues, in the order of its page
async function readFirstIssues({
	topicId,
	inspectionKind,
	recipientUserId,
}: Pick<TransferOffer["offeredTopics"][number], "topicId" | "inspectionKind"> & {
	recipientUserId: string
}): Promise<OfferedInspection["issues"]> {
	const inspectionFindingsPage = await readInspectionFindings({
		topicId,
		userId: recipientUserId,
		statuses: actionableInspectionFindingStatuses,
		pageNumber: 1,
		pageSize: TRANSFER_PAGE_ISSUE_COUNT,
		// Tech Stack lists each upgrade
		includePackageChanges: inspectionKind === "upgrades",
	})
	return toInspectionIssues(inspectionFindingsPage ?? { findings: [] })
		.slice(0, TRANSFER_PAGE_ISSUE_COUNT)
		.map((inspectionIssue) => ({
			title: toInspectionIssueTitle(inspectionIssue),
			impact: inspectionIssue.inspectionFinding?.impact,
		}))
}

// store when the recipient first saw the offer, or when its sender first saw how the offer ended
async function markOfferSeen(offerToken: string, seenColumn: "recipientSeenAt" | "senderSeenAt"): Promise<void> {
	await db.transaction(async (transaction) => {
		// lock the rows in the order that every other writer uses
		await lockTransferOffers(transaction, eq(topicTransferOffers.token, offerToken))

		// keep the time of the first visit
		await transaction
			.update(topicTransferOffers)
			.set({ [seenColumn]: new Date() })
			.where(and(eq(topicTransferOffers.token, offerToken), isNull(topicTransferOffers[seenColumn])))
	})
}
