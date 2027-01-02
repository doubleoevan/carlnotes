// what the next Inspection of each offered Topic would cost the recipient.
// the price follows the recipient's own plan or provider key, and the read uses the recipient's own GitHub access

import type { NextInspectionOwner } from "@carlnotes/contracts/inspectionWork"
import type { PendingWait } from "@carlnotes/contracts/pendingWork"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import type { TransferEstimatesResponse, TransferPlanRefusal } from "@carlnotes/contracts/topicTransfers"
import { hasInspectionPlan, isOverRepositoryLimit } from "@carlnotes/db/inspectionPlan"
import { cacheJson } from "@carlnotes/db/redis"
import {
	type InspectionQuotes,
	type InspectionReadQuote,
	previewInspectionReadOptions,
} from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { readRecipientRepositoryAccess } from "./offeredRepositoryAccess"
import { loadTransferOffer, readTransferPageReader } from "./transferOfferRows"

/**
 * Returns the estimates of an open offer to its recipient, or null for anybody else or a hidden repository.
 * Returns "pending" while an estimate runs for a client that polls.
 */
export async function readTransferEstimates({
	offerToken,
	userId,
	pendingWait,
}: {
	offerToken: string
	userId: string
	pendingWait: PendingWait | undefined
}): Promise<TransferEstimatesResponse | "pending" | null> {
	// only the recipient of an open offer gets estimates, because an estimate reads the repository
	const transferOffer = await loadTransferOffer(offerToken)
	if (
		!transferOffer ||
		transferOffer.outcome ||
		(await readTransferPageReader(transferOffer, userId)) !== "recipient"
	) {
		return null
	}

	// a private repository needs the recipient's own GitHub access
	const { offeredRepository, offeredTopics } = transferOffer
	const recipientRepositoryAccess = await readRecipientRepositoryAccess({ recipientUserId: userId, offeredRepository })
	if (recipientRepositoryAccess.repositoryAccess !== "visible") {
		return null
	}

	// estimate every Inspection at the same time.
	// an Inspection whose estimate fails shows no price
	const nextOwner = { userId, githubGrantId: recipientRepositoryAccess.githubGrantId }
	const offeredInspectionQuotes = await Promise.all(
		offeredTopics.map(({ topicId }) => previewNextInspection({ topicId, nextOwner, pendingWait })),
	)

	// pair each price with its Inspection
	const transferEstimates: TransferEstimatesResponse["estimates"] = []
	for (const [i, { inspectionKind }] of offeredTopics.entries()) {
		const inspectionQuotes = offeredInspectionQuotes[i]
		if (inspectionQuotes === "pending") {
			return "pending"
		}
		transferEstimates.push({
			inspectionKind,
			estimate: inspectionQuotes ? toTransferEstimate(inspectionQuotes.quote) : null,
		})
	}

	// return the estimates, with the reason if the recipient's plan can't run the Inspections
	return {
		planRefusal: await readPlanRefusal(userId, offeredRepository.githubRepositoryId),
		estimates: transferEstimates,
	}
}

// the quotes of a Topic's next Inspection for the recipient, or null if the preview fails.
// a failure is stored for a minute, so that the polls for the other prices don't start the failed preview again
function previewNextInspection({
	topicId,
	nextOwner,
	pendingWait,
}: {
	topicId: string
	nextOwner: NextInspectionOwner
	pendingWait: PendingWait | undefined
}): Promise<InspectionQuotes | "pending" | null> {
	return cacheJson({
		key: `next-owner-estimate:${nextOwner.userId}:${topicId}:${pendingWait}`,
		ttlMs: MINUTE_MS,
		isStorable: (inspectionQuotes) => inspectionQuotes === null,
		load: () =>
			previewInspectionReadOptions(topicId, nextOwner.userId, { ownerFull: false, pendingWait, nextOwner }).catch(
				(error) => {
					reportErrorName(error, "inspection", { step: "nextOwnerEstimate" })
					return null
				},
			),
	})
}

// the part of a quote that the page shows
function toTransferEstimate({
	mode,
	reasons,
	estimateCents,
	estimateLowCents,
	estimateHighCents,
}: InspectionReadQuote): TransferEstimatesResponse["estimates"][number]["estimate"] {
	return { readMode: mode, readReasons: reasons, estimateCents, estimateLowCents, estimateHighCents }
}

// why the recipient's plan can't run Inspections of the repository, or null if it can
async function readPlanRefusal(userId: string, githubRepositoryId: number): Promise<TransferPlanRefusal | null> {
	if (!(await hasInspectionPlan(userId))) {
		return "planWithoutInspections"
	}
	return (await isOverRepositoryLimit(userId, githubRepositoryId)) ? "overRepositoryLimit" : null
}
