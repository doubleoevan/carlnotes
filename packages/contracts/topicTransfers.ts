// the contracts of a Topic Transfer: the offer, the page that the recipient opens, and what each request returns.
// an offer includes only Inspections of one repository, and the recipient takes over all of them together

import { z } from "zod"
import { type InspectionKind, inspectionKinds } from "./enums"
import { inspectionFindingImpacts } from "./inspectionFindings"
import { inspectionReportCardResponse } from "./inspectionReportCards"
import { inviteEmailAddress, isInviteToken } from "./invites"
import { profileIdentity } from "./profiles"
import { DAY_MS } from "./time"
import { displayEnum } from "./tolerantReads"

// how an offer ended
export const transferOfferOutcomes = ["accepted", "declined", "withdrawn", "expired"] as const
export type TransferOfferOutcome = (typeof transferOfferOutcomes)[number]

// the days that an offer lasts if no full read gets too old first, and a sender's limit of offers in a UTC day
export const TRANSFER_OFFER_DAYS = 30
export const DAILY_TRANSFER_OFFER_LIMIT = 20

// how many open issues of each Inspection the page lists
export const TRANSFER_PAGE_ISSUE_COUNT = 3

// what the token of an offer starts with. the token of an invite is a bare uuid, and both open at the same address
export const OFFER_TOKEN_PREFIX = "transfer-"

/**
 * Returns true if a token from a link has the shape of an offer's token.
 */
export function isOfferToken(linkToken: string): boolean {
	return linkToken.startsWith(OFFER_TOKEN_PREFIX) && isInviteToken(linkToken)
}

/**
 * Returns when a new offer ends. It ends after 30 days, or earlier if an offered full read gets too old first.
 */
export function toTransferOfferExpiresAt(fullReadEndDates: (string | null)[], offeredAt: Date): Date {
	const fullReadEndTimesMs = fullReadEndDates.flatMap((fullReadEndDate) =>
		fullReadEndDate ? [Date.parse(fullReadEndDate)] : [],
	)
	return new Date(Math.min(offeredAt.getTime() + TRANSFER_OFFER_DAYS * DAY_MS, ...fullReadEndTimesMs))
}

/**
 * Returns true if an Inspection stays open to its earlier readers after a takeover. A Security Inspection and an
 * Inspection of a repository that isn't public close for the former owner and the followers.
 */
export function isInspectionOpenAfterTransfer({
	inspectionKind,
	repositoryVisibility,
}: {
	inspectionKind: InspectionKind
	repositoryVisibility: string
}): boolean {
	return inspectionKind !== "security" && repositoryVisibility === "public"
}

// one Inspection of the repository that the modal names
const inspectionOfRepository = z.object({ topicId: z.string(), inspectionKind: displayEnum(inspectionKinds) })

// one Inspection that its owner can offer. fullReadExpiresAt is null if the next Inspection is a full read anyway.
// isKeptOpen says whether the former owner and the followers can still open it after the takeover
const offerableTopic = inspectionOfRepository.extend({
	fullReadExpiresAt: z.string().nullable(),
	isKeptOpen: z.boolean(),
})
export type OfferableTopic = z.infer<typeof offerableTopic>

// an open offer as its sender sees it. recipient is the named account.
// recipientEmail is the address that the person has to verify first
const sentTransferOffer = z.object({
	offeredTopics: z.array(inspectionOfRepository),
	recipient: profileIdentity.nullable(),
	recipientEmail: z.string().nullable(),
	offerExpiresAt: z.string(),
})
export type SentTransferOffer = z.infer<typeof sentTransferOffer>

// what the modal shows: the repository, its Inspections that can be offered now, and the open offers of the others.
// making and withdrawing an offer return the same
export const topicTransferResponse = z.object({
	repositoryName: z.string(),
	offerableTopics: z.array(offerableTopic),
	openOffers: z.array(sentTransferOffer),
})
export type TopicTransferResponse = z.infer<typeof topicTransferResponse>

// what the modal sends: the picked Inspections, and one account or one address
export const transferOfferPayload = z.object({
	topicIds: z.array(z.string().min(1)).min(1).max(inspectionKinds.length),
	recipient: z.union([z.object({ userId: z.string().min(1) }), z.object({ email: inviteEmailAddress })]),
})
export type TransferOfferPayload = z.infer<typeof transferOfferPayload>

// why an offer isn't made. notAccepting means that the recipient takes no invites from the sender.
// changed means that a picked Inspection can't be offered now
export const transferOfferRefusals = ["limited", "notAccepting", "unknownPerson", "changed", "emailFailed"] as const
export type TransferOfferRefusal = (typeof transferOfferRefusals)[number]
export const transferOfferRefusalResponse = z.object({ refusal: displayEnum(transferOfferRefusals) })

// who reads the page of an offer. a visitor isn't signed in.
// an unverifiedUser has the offered address and has yet to verify it
export const transferPageReaders = ["visitor", "otherUser", "unverifiedUser", "sender", "recipient"] as const
export type TransferPageReader = (typeof transferPageReaders)[number]

// whether the page may name the repository: yes, not before the person proves access, or not while GitHub is
// unavailable
const transferRepositoryAccesses = ["visible", "private", "unavailable"] as const
export type TransferRepositoryAccess = (typeof transferRepositoryAccesses)[number]

// an offered Inspection with the name that its link needs
const transferPageTopic = z.object({
	topicId: z.string(),
	topicName: z.string(),
	inspectionKind: displayEnum(inspectionKinds),
})
export type TransferPageTopic = z.infer<typeof transferPageTopic>

// one offered Inspection as its reader may see it. reportCard is null if the reader may not see it.
// only the recipient gets the first issues, and an upgrade among them has no impact
const offeredInspection = z.object({
	inspectionKind: displayEnum(inspectionKinds),
	isKeptOpen: z.boolean(),
	reportCard: inspectionReportCardResponse.shape.reportCard,
	issues: z.array(z.object({ title: z.string(), impact: z.enum(inspectionFindingImpacts).optional() })).optional(),
})
export type OfferedInspection = z.infer<typeof offeredInspection>

// the page of an offer, with only what its reader may see. outcome is null while the offer is open.
// offeredInspections is empty for an ended offer
export const transferPageResponse = z.object({
	offerOutcome: displayEnum(transferOfferOutcomes).nullable(),
	senderUsername: z.string(),
	offerExpiresAt: z.string(),
	pageReader: z.enum(transferPageReaders),
	repositoryAccess: z.enum(transferRepositoryAccesses),
	repositoryName: z.string().nullable(),
	offeredInspections: z.array(offeredInspection),
	// the offered Inspections that the reader owns now.
	// the sender owns them until the takeover, and the recipient after it
	ownTopics: z.array(transferPageTopic),
})
export type TransferPageResponse = z.infer<typeof transferPageResponse>

// why the recipient's plan can't run the Inspections yet
const transferPlanRefusals = ["planWithoutInspections", "overRepositoryLimit"] as const
export type TransferPlanRefusal = (typeof transferPlanRefusals)[number]

// what the next Inspection of one offered Topic would cost the recipient. a failed estimate is null
const transferEstimate = z.object({
	inspectionKind: displayEnum(inspectionKinds),
	estimate: z
		.object({
			readMode: z.enum(["full", "incremental"]),
			readReasons: z.array(z.string()),
			estimateCents: z.number().int().nonnegative(),
			estimateLowCents: z.number().int().nonnegative().optional(),
			estimateHighCents: z.number().int().nonnegative().optional(),
		})
		.nullable(),
})
export type TransferEstimate = z.infer<typeof transferEstimate>

// the estimates at the prices of the recipient's own plan or provider key.
// planRefusal is null if the plan can run the Inspections
export const transferEstimatesResponse = z.object({
	planRefusal: displayEnum(transferPlanRefusals).nullable(),
	estimates: z.array(transferEstimate),
})
export type TransferEstimatesResponse = z.infer<typeof transferEstimatesResponse>

// why a takeover changes nothing. accountUnavailable means that one of the two accounts can't take part.
// repositoryUnavailable means that the recipient's access to a private repository isn't proven
const transferAcceptRefusals = [
	"ended",
	"notRecipient",
	"accountUnavailable",
	"inspectionRunning",
	"alreadyInspected",
	"repositoryUnavailable",
] as const
export type TransferAcceptRefusal = (typeof transferAcceptRefusals)[number]

// what a takeover returns: the Inspections that the recipient now owns
export const transferAcceptResponse = z.object({ topics: z.array(transferPageTopic) })
export type TransferAcceptResponse = z.infer<typeof transferAcceptResponse>

// a refused takeover, with the Inspection that the person already has
export const transferAcceptRefusalResponse = z.object({
	refusal: displayEnum(transferAcceptRefusals),
	existingTopic: transferPageTopic.optional(),
})
export type TransferAcceptRefusalResponse = z.infer<typeof transferAcceptRefusalResponse>

// an offer on Activity. the recipient sees an open offer, and the sender sees an ended offer.
// repositoryName is null for a person who can't see the repository
export const transferNotice = z.object({
	offerToken: z.string(),
	// the other person: the sender of an open offer, or the recipient of an ended one, by username or email address
	otherPersonName: z.string(),
	repositoryName: z.string().nullable(),
	inspectionKinds: z.array(displayEnum(inspectionKinds)),
	offerOutcome: displayEnum(transferOfferOutcomes).nullable(),
	offerExpiresAt: z.string(),
	// true until the person opens the page of the offer
	isNew: z.boolean(),
})
export type TransferNotice = z.infer<typeof transferNotice>
