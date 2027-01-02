// tests for the takeover page's words: whose offer it is, what comes next and what it costs, and how an offer ended
import { expect, test } from "bun:test"
import type { TransferEstimate, TransferPageResponse } from "@carlnotes/contracts/topicTransfers"
import {
	toEndedOfferLines,
	toNextInspectionLines,
	toOfferedInspectionLine,
	toOfferSenderLine,
	toPrivateRepositoryOfferTitle,
	toTakeoverLines,
} from "./topicTransferPage"

// the recipient's page of an open offer
const OPEN_TRANSFER_PAGE: TransferPageResponse = {
	offerOutcome: null,
	senderUsername: "evan",
	offerExpiresAt: "2026-10-28T09:00:00.000Z",
	pageReader: "recipient",
	repositoryAccess: "visible",
	repositoryName: "roastery-labs/bean-market",
	offeredInspections: [
		{ inspectionKind: "performance", isKeptOpen: true, reportCard: null },
		{ inspectionKind: "quality", isKeptOpen: true, reportCard: null },
		{ inspectionKind: "security", isKeptOpen: false, reportCard: null },
	],
	ownTopics: [],
}
const INCREMENTAL_READ_ESTIMATE: NonNullable<TransferEstimate["estimate"]> = {
	readMode: "incremental",
	readReasons: [],
	estimateCents: 640,
	estimateLowCents: 400,
	estimateHighCents: 900,
}

test("the offer names its sender, its recipient and its last day", () => {
	expect(toOfferSenderLine(OPEN_TRANSFER_PAGE)).toBe("evan offers it to you until October 28, 2026.")
	expect(toOfferSenderLine({ ...OPEN_TRANSFER_PAGE, pageReader: "otherUser" })).toContain("to somebody else until")
	expect(toPrivateRepositoryOfferTitle(OPEN_TRANSFER_PAGE)).toBe(
		"evan offers you the inspection of a private repository",
	)

	// the sender reads about their own offer
	expect(toOfferSenderLine({ ...OPEN_TRANSFER_PAGE, pageReader: "sender" })).toBe(
		"You offer it until October 28, 2026.",
	)
	expect(toPrivateRepositoryOfferTitle({ ...OPEN_TRANSFER_PAGE, pageReader: "sender" })).toBe(
		"You offer the inspection of a private repository",
	)
})

test("an Inspection counts its open issues, and a closed Security report says how to see it", () => {
	const reportCard = { openCount: 1 } as never
	expect(toOfferedInspectionLine({ inspectionKind: "performance", reportCard }, "visitor")).toBe("1 open issue")
	expect(toOfferedInspectionLine({ inspectionKind: "quality", reportCard: { openCount: 0 } as never }, "visitor")).toBe(
		"No open issues",
	)

	// each reader reads why Security's report is closed to them
	const securityReportLines = (["visitor", "otherUser", "unverifiedUser", "sender", "recipient"] as const).map(
		(pageReader) => toOfferedInspectionLine({ inspectionKind: "security", reportCard: null }, pageReader),
	)
	expect(securityReportLines).toEqual([
		"Sign in to see it",
		"Only the person it was offered to can see it",
		"Confirm your email to see it",
		"Only the person you offer it to can see it here",
		"No report card yet",
	])
})

test("the next inspection says what it reads, why, and what it costs", () => {
	expect(toNextInspectionLines(INCREMENTAL_READ_ESTIMATE, "2026-10-05T12:00:00.000Z")).toEqual([
		"The next inspection reads only what changed since October 5, 2026.",
		"Estimate: between $4 and $9",
	])
	expect(
		toNextInspectionLines({ ...INCREMENTAL_READ_ESTIMATE, readMode: "full", readReasons: ["age"] }, undefined)[0],
	).toBe("The next inspection reads everything. The last full read was at least 90 days ago.")

	// a failed estimate gives no reason and no price
	expect(toNextInspectionLines(null, "2026-10-05T12:00:00.000Z")).toEqual([
		"The estimate for the next inspection isn't available right now.",
	])
})

test("the recipient learns what they get, which plan they need and who can still read", () => {
	const freeReportsLine = "You get every report, the history and the Fix Prompts at once, for free."
	const noChargeLine = "Nothing runs and nothing is charged until you start it."
	const readerAccessLines = [
		"evan and the followers can still read Performance and Code Quality until you remove them.",
		"evan and the followers can no longer open Security.",
	]

	// the plan's line waits for the estimates
	expect(toTakeoverLines({ ...OPEN_TRANSFER_PAGE, transferEstimates: undefined })).toEqual([
		freeReportsLine,
		noChargeLine,
		...readerAccessLines,
	])
	const planLines = ([null, "planWithoutInspections", "overRepositoryLimit"] as const).map(
		(planRefusal) => toTakeoverLines({ ...OPEN_TRANSFER_PAGE, transferEstimates: { planRefusal, estimates: [] } })[1],
	)
	expect(planLines).toEqual([
		"Your plan can run the next inspection.",
		"The next inspection needs an Enterprise plan.",
		"Your plan already inspects as many repositories as it allows, so the next inspection needs a larger one.",
	])
})

test("an ended offer says how it ended", () => {
	const toEndedOfferTitle = (transferPageFields: Partial<TransferPageResponse>): string =>
		toEndedOfferLines({ ...OPEN_TRANSFER_PAGE, ...transferPageFields }).title
	const ownTopic = { topicId: "topic-1", topicName: "roastery-labs/bean-market", inspectionKind: "quality" as const }

	// an offer that nobody took over. only the recipient reads that they turned the offer down
	expect(toEndedOfferTitle({ offerOutcome: "withdrawn" })).toBe("evan withdrew this offer.")
	expect(toEndedOfferTitle({ offerOutcome: "expired" })).toBe("This offer ended on October 28, 2026.")
	expect(toEndedOfferTitle({ offerOutcome: "declined" })).toBe("You turned this offer down.")
	expect(toEndedOfferTitle({ offerOutcome: "declined", pageReader: "otherUser" })).toBe("This offer has ended.")
	expect(toEndedOfferTitle({ offerOutcome: "accepted", pageReader: "visitor" })).toBe("This offer was taken over.")

	// the new owner's Inspections come first, whatever the offer's own end was
	expect(toEndedOfferTitle({ offerOutcome: "accepted", ownTopics: [ownTopic] })).toBe("This inspection is yours now.")
	expect(toEndedOfferTitle({ offerOutcome: "withdrawn", ownTopics: [ownTopic, ownTopic] })).toBe(
		"These inspections are yours now.",
	)
})

test("the sender of an ended offer reads how it ended, and can offer it again", () => {
	const toSenderEndedOfferLines = (
		offerOutcome: TransferPageResponse["offerOutcome"],
	): { title: string; line: string } =>
		toEndedOfferLines({
			...OPEN_TRANSFER_PAGE,
			offerOutcome,
			pageReader: "sender",
			ownTopics: [{ topicId: "topic-1", topicName: "roastery-labs/bean-market", inspectionKind: "quality" }],
		})
	expect(toSenderEndedOfferLines("declined")).toEqual({
		title: "This offer was turned down.",
		line: "You can offer it again.",
	})
	expect(toSenderEndedOfferLines("withdrawn").title).toBe("You withdrew this offer.")
	expect(toSenderEndedOfferLines("expired").title).toBe("This offer ended on October 28, 2026.")
	expect(toSenderEndedOfferLines("accepted")).toEqual({ title: "This offer was taken over.", line: "" })
})
