// the invented offer that the takeover page's stories show, as each person who opens its link may see it

import type {
	OfferedInspection,
	TransferEstimate,
	TransferEstimatesResponse,
	TransferPageReader,
	TransferPageResponse,
} from "@carlnotes/contracts/topicTransfers"
import { toInspectionStoryReport } from "@carlnotes/core/lib/inspectionReportCardStories"
import { STORY_PEOPLE } from "../fixtures"

/** The token of the offer's link. */
export const STORY_OFFER_TOKEN = "transfer-story"

// the four offered Inspections with the first issues of each. a Tech Stack issue is an upgrade and has no impact
const OFFERED_INSPECTIONS: OfferedInspection[] = (["performance", "quality", "upgrades", "security"] as const).map(
	(inspectionKind) => ({
		inspectionKind,
		isKeptOpen: inspectionKind !== "security",
		reportCard: toInspectionStoryReport(inspectionKind).reportCard,
		issues: {
			performance: [
				{ title: "Orders load once per row", impact: "high" as const },
				{ title: "No index on the orders of a shop", impact: "high" as const },
				{ title: "Images resize on every request", impact: "medium" as const },
			],
			quality: [
				{ title: "Three copies of the price rules", impact: "medium" as const },
				{ title: "The checkout has no test for a refund", impact: "medium" as const },
			],
			upgrades: [{ title: "Hono 5 streams large uploads" }, { title: "Drizzle prepares repeated queries" }],
			security: [{ title: "A customer can read another customer's order", impact: "high" as const }],
		}[inspectionKind],
	}),
)

/** The page of the offer as its recipient reads it. */
export const RECIPIENT_TRANSFER_PAGE: TransferPageResponse = {
	offerOutcome: null,
	senderUsername: STORY_PEOPLE[2].username,
	offerExpiresAt: "2026-10-28T09:00:00.000Z",
	pageReader: "recipient",
	repositoryAccess: "visible",
	repositoryName: "roastery-labs/bean-market",
	offeredInspections: OFFERED_INSPECTIONS,
	ownTopics: [],
}

/**
 * Returns the page as anybody but the recipient reads it. The page lists no issues and has no report card for Security.
 */
export function toNonRecipientTransferPage(pageReader: Exclude<TransferPageReader, "recipient">): TransferPageResponse {
	return {
		...RECIPIENT_TRANSFER_PAGE,
		pageReader,
		offeredInspections: OFFERED_INSPECTIONS.map(({ issues: _issues, ...offeredInspection }) =>
			offeredInspection.inspectionKind === "security" ? { ...offeredInspection, reportCard: null } : offeredInspection,
		),
	}
}

/**
 * Returns the page of a private repository's offer before the reader has proven their access.
 */
export function toPrivateRepositoryTransferPage(pageReader: TransferPageResponse["pageReader"]): TransferPageResponse {
	return {
		...RECIPIENT_TRANSFER_PAGE,
		pageReader,
		repositoryAccess: "private",
		repositoryName: null,
		offeredInspections: [],
	}
}

/**
 * Returns the page of an ended offer as its recipient reads it, with the given fields in place of the page's own.
 */
export function toEndedTransferPage(
	offerOutcome: NonNullable<TransferPageResponse["offerOutcome"]>,
	transferPageFields: Partial<TransferPageResponse> = {},
): TransferPageResponse {
	return { ...toPrivateRepositoryTransferPage("recipient"), offerOutcome, ...transferPageFields }
}

/** The offered Inspections as the Topics that their owner opens from the page. */
export const OFFERED_TOPICS = OFFERED_INSPECTIONS.map(({ inspectionKind }) => ({
	topicId: `topic-${inspectionKind}`,
	topicName: "roastery-labs/bean-market",
	inspectionKind,
}))

// the estimate of a next inspection that reads only what changed
const INCREMENTAL_READ_ESTIMATE: TransferEstimate["estimate"] = {
	readMode: "incremental",
	readReasons: [],
	estimateCents: 640,
	estimateLowCents: 400,
	estimateHighCents: 900,
}

/** The next inspections read only what changed. The recipient's plan can't run an inspection yet. */
export const INCREMENTAL_READ_TRANSFER_ESTIMATES: TransferEstimatesResponse = {
	planRefusal: "planWithoutInspections",
	estimates: OFFERED_INSPECTIONS.map(({ inspectionKind }) => ({ inspectionKind, estimate: INCREMENTAL_READ_ESTIMATE })),
}

/** The full read of Performance is too old, the rules of Code Quality changed, and the estimate of Security failed. */
export const FULL_READ_TRANSFER_ESTIMATES: TransferEstimatesResponse = {
	planRefusal: null,
	estimates: [
		{ inspectionKind: "performance", estimate: toFullReadEstimate("age") },
		{ inspectionKind: "quality", estimate: toFullReadEstimate("rules") },
		{ inspectionKind: "upgrades", estimate: INCREMENTAL_READ_ESTIMATE },
		{ inspectionKind: "security", estimate: null },
	],
}

// the estimate of a next inspection that reads everything
function toFullReadEstimate(readReason: string): TransferEstimate["estimate"] {
	return {
		readMode: "full",
		readReasons: [readReason],
		estimateCents: 7400,
		estimateLowCents: 6000,
		estimateHighCents: 9000,
	}
}
