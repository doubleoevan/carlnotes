// what the takeover page says to each person who opens an offer: whose offer it is, what each Inspection costs next,
// what the recipient gets, and how an offer ended
import type { UnknownCase } from "@carlnotes/contracts/enums"
import { toCountLabel } from "@carlnotes/contracts/text"
import { toUtcDateText } from "@carlnotes/contracts/time"
import type {
	OfferedInspection,
	TransferAcceptRefusal,
	TransferEstimate,
	TransferEstimatesResponse,
	TransferPageReader,
	TransferPageResponse,
	TransferPlanRefusal,
} from "@carlnotes/contracts/topicTransfers"
import { INSPECTION_REPORT_CARD_COPY } from "@carlnotes/core/lib/inspectionReportCard"
import { inspectionReadReason } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { inspectionPriceText, NEW_INSPECTION_COPY } from "@carlnotes/core/lib/newInspection"
import { toInspectionKindNamesText } from "@carlnotes/core/lib/topicTransfer"

// the lines that the page shows both before a takeover and after a refused takeover
const OTHER_USER_LINE = "This offer is for another account."
const ENDED_OFFER_LINE = "This offer has ended."

// the page's fixed words
export const TRANSFER_PAGE_COPY = {
	pageTitle: "Take over an Inspection",
	docsLabel: "How a takeover works",
	docsPath: "/docs/inspections/take-over-an-inspection/",

	// the two answers, and the question before a decline
	acceptAction: "Take it over",
	acceptingAction: "Taking it over…",
	declineAction: "No thanks",
	declineTitle: "Turn this offer down?",
	declineBody: "The offer ends, and nothing changes hands.",
	declineConfirmAction: "Turn it down",
	declineCancelAction: "Keep it",

	// what the recipient reads before they take the Inspections over
	estimatingLine: "Estimating the next inspection…",
	estimateFailedLine: "The estimate for the next inspection isn't available right now.",
	freeReportsLine: "You get every report, the history and the Fix Prompts at once, for free.",
	noChargeLine: "Nothing runs and nothing is charged until you start it.",
	openOwnInspectionAction: "Open yours",

	// a repository that the page may not name yet
	connectGithubLine: "Connect GitHub and pick the repository to see its reports.",
	connectGithubAction: "Connect GitHub",
	connectGithubFailedLine: "GitHub didn't open. Try again.",
	signInLine: "Sign in to see it.",
	signInAction: "Log in",
	githubUnavailableTitle: "GitHub isn't answering right now.",
	githubUnavailableLine: "Carl has to check the repository there before he shows this offer.",

	// another account, and an account whose email isn't verified
	otherUserLine: `${OTHER_USER_LINE} `,
	signOutAction: "Log out",
	otherUserFollowUp: " and sign in with the one it was sent to.",
	sendLinkAction: "Send the link again",
	sendLinkFailedLine: "The link didn't go out. Try again in a minute.",

	// a link without an offer, and a page that didn't load
	missingOfferTitle: "Carl doesn't know that offer.",
	missingOfferLine: "Check that the link is complete, or ask for a new one.",
	loadFailedTitle: "Carl couldn't load this offer.",
	loadFailedLine: "Check your connection and try again.",
	tryAgainAction: "Try again",
} as const

/**
 * Why a takeover changed nothing, as the person who pressed the button reads it.
 */
export const TRANSFER_ACCEPT_REFUSAL_LINES: Record<TransferAcceptRefusal | UnknownCase, string> = {
	ended: ENDED_OFFER_LINE,
	notRecipient: OTHER_USER_LINE,
	accountUnavailable: "One of the two accounts can't take part right now. Nothing changed.",
	inspectionRunning: "Carl is still working on one of these inspections. Nothing changed. Try again in an hour.",
	alreadyInspected: "You already have one of these inspections. Nothing changed.",
	repositoryUnavailable: "Carl can't read this repository with your GitHub account. Nothing changed.",
	unknown: "That didn't go through. Nothing changed. Try again.",
}

// why anybody but the recipient doesn't see Security's report card
const CLOSED_SECURITY_REPORT_LINES: Record<Exclude<TransferPageReader, "recipient">, string> = {
	visitor: "Sign in to see it",
	otherUser: "Only the person it was offered to can see it",
	unverifiedUser: "Confirm your email to see it",
	sender: "Only the person you offer it to can see it here",
}

/**
 * Returns whose offer it is, and until when.
 */
export function toOfferSenderLine({
	senderUsername,
	offerExpiresAt,
	pageReader,
}: Pick<TransferPageResponse, "senderUsername" | "offerExpiresAt" | "pageReader">): string {
	const offerEndDateText = toUtcDateText(new Date(offerExpiresAt))
	if (pageReader === "sender") {
		return `You offer it until ${offerEndDateText}.`
	}
	return `${senderUsername} offers it to ${pageReader === "otherUser" ? "somebody else" : "you"} until ${offerEndDateText}.`
}

/**
 * Returns the title of an offer whose repository the page may not name.
 */
export function toPrivateRepositoryOfferTitle({
	senderUsername,
	pageReader,
}: Pick<TransferPageResponse, "senderUsername" | "pageReader">): string {
	if (pageReader === "sender") {
		return "You offer the inspection of a private repository"
	}
	const recipientText = pageReader === "otherUser" ? "somebody else" : "you"
	return `${senderUsername} offers ${recipientText} the inspection of a private repository`
}

/**
 * Returns what a user with an unverified email has to do before they can take the offer over.
 */
export function toConfirmEmailLine(userEmail: string): string {
	return `Confirm ${userEmail} to take it over. The link is in the email that you got when you signed up.`
}

/**
 * Returns what the page says once the verification link has gone out again.
 */
export function toVerificationLinkSentLine(userEmail: string): string {
	return `The link is on its way to ${userEmail}.`
}

/**
 * Returns the line of an offered Inspection: how many issues wait, or why it shows none.
 */
export function toOfferedInspectionLine(
	{ inspectionKind, reportCard }: Pick<OfferedInspection, "inspectionKind" | "reportCard">,
	pageReader: TransferPageReader,
): string {
	if (reportCard) {
		return reportCard.openCount > 0
			? toCountLabel(reportCard.openCount, "open issue")
			: INSPECTION_REPORT_CARD_COPY.noOpenIssuesLine
	}

	// only the recipient reads Security's report card
	return inspectionKind === "security" && pageReader !== "recipient"
		? CLOSED_SECURITY_REPORT_LINES[pageReader]
		: "No report card yet"
}

/**
 * Returns what the next inspection reads and costs. The read covers only what changed since the last report, or
 * everything with the reason. A failed estimate gets one line that says so.
 */
export function toNextInspectionLines(
	inspectionEstimate: TransferEstimate["estimate"],
	reportGradedAt: string | undefined,
): string[] {
	if (!inspectionEstimate) {
		return [TRANSFER_PAGE_COPY.estimateFailedLine]
	}

	// say whether the next inspection reads the changes alone or everything
	const sinceDateText = reportGradedAt ? ` since ${toUtcDateText(new Date(reportGradedAt))}` : ""
	const fullReadReason = inspectionReadReason(inspectionEstimate.readReasons)
	const readModeLine =
		inspectionEstimate.readMode === "incremental"
			? `The next inspection reads only what changed${sinceDateText}.`
			: ["The next inspection reads everything.", fullReadReason].filter(Boolean).join(" ")
	return [readModeLine, `${NEW_INSPECTION_COPY.estimateLabel} ${inspectionPriceText(inspectionEstimate)}`]
}

/**
 * Returns what the recipient gets, which plan runs the next inspection, that nothing starts by itself, and who can
 * still read the reports.
 */
export function toTakeoverLines({
	senderUsername,
	offeredInspections,
	transferEstimates,
}: Pick<TransferPageResponse, "senderUsername" | "offeredInspections"> & {
	transferEstimates: TransferEstimatesResponse | undefined
}): string[] {
	// the Inspections that the sender and the followers keep and lose
	const keptOpenInspectionNames = toInspectionKindNamesText(offeredInspections.filter(({ isKeptOpen }) => isKeptOpen))
	const closedInspectionNames = toInspectionKindNamesText(offeredInspections.filter(({ isKeptOpen }) => !isKeptOpen))
	const planLine = transferEstimates && toPlanLine(transferEstimates.planRefusal)
	return [
		TRANSFER_PAGE_COPY.freeReportsLine,
		...(planLine ? [planLine] : []),
		TRANSFER_PAGE_COPY.noChargeLine,
		...(keptOpenInspectionNames
			? [`${senderUsername} and the followers can still read ${keptOpenInspectionNames} until you remove them.`]
			: []),
		...(closedInspectionNames
			? [`${senderUsername} and the followers can no longer open ${closedInspectionNames}.`]
			: []),
	]
}

/**
 * Returns how an offer ended, as its title and the line under it.
 */
export function toEndedOfferLines(transferPage: TransferPageResponse): { title: string; line: string } {
	// the recipient who took the offer over opens their Inspections from here
	const { offerOutcome, pageReader, senderUsername, ownTopics } = transferPage
	if (ownTopics.length > 0 && pageReader !== "sender") {
		return ownTopics.length === 1
			? { title: "This inspection is yours now.", line: "Nothing runs until you start it or turn its schedule on." }
			: { title: "These inspections are yours now.", line: "Nothing runs until you start one or turn a schedule on." }
	}

	// anybody else reads only that somebody took the offer over
	if (offerOutcome === "accepted") {
		return { title: "This offer was taken over.", line: pageReader === "visitor" ? "Sign in if it was you." : "" }
	}

	// an offer that nobody took over can be made again
	return {
		title: toUnacceptedOfferTitle(transferPage),
		line: pageReader === "sender" ? "You can offer it again." : `Ask ${senderUsername} for a new one.`,
	}
}

// how an offer that nobody took over ended
function toUnacceptedOfferTitle({
	offerOutcome,
	pageReader,
	senderUsername,
	offerExpiresAt,
}: TransferPageResponse): string {
	if (offerOutcome === "withdrawn") {
		return `${pageReader === "sender" ? "You" : senderUsername} withdrew this offer.`
	}
	if (offerOutcome === "expired") {
		return `This offer ended on ${toUtcDateText(new Date(offerExpiresAt))}.`
	}

	// say only to the sender and the recipient that the offer was declined
	if (offerOutcome === "declined" && pageReader === "sender") {
		return "This offer was turned down."
	}
	if (offerOutcome === "declined" && pageReader === "recipient") {
		return "You turned this offer down."
	}
	return ENDED_OFFER_LINE
}

// which plan runs the next inspection, or null for a reason that this version of the app doesn't know
function toPlanLine(planRefusal: TransferEstimatesResponse["planRefusal"]): string | null {
	return planRefusal === null ? "Your plan can run the next inspection." : PLAN_REFUSAL_LINES[planRefusal]
}
const PLAN_REFUSAL_LINES: Record<TransferPlanRefusal | UnknownCase, string | null> = {
	planWithoutInspections: "The next inspection needs an Enterprise plan.",
	overRepositoryLimit:
		"Your plan already inspects as many repositories as it allows, so the next inspection needs a larger one.",
	unknown: null,
}
