// checks the transfer modal's lines about a new offer and an open offer, and the sentence of each refusal
import { expect, test } from "bun:test"
import { transferOfferRefusals } from "@carlnotes/contracts/topicTransfers"
import { TRANSFER_OFFER_REFUSAL_LINES, toOpenOfferLines, toTransferOfferLines } from "./topicTransfer"
import {
	OFFERABLE_STORY_TRANSFER,
	OFFERED_STORY_TRANSFER,
	PARTLY_OFFERED_STORY_TRANSFER,
	TRANSFER_STORY_RECIPIENT_EMAIL,
	UNVERIFIED_EMAIL_STORY_TRANSFER,
} from "./topicTransferStories"

// the four Inspections of a public repository, offered four weeks before their full reads get too old
const { offerableTopics } = OFFERABLE_STORY_TRANSFER
const OFFERED_AT = new Date("2026-10-01T12:00:00.000Z")

test("the lines of a new offer say what moves, what stays, who can still read, and when the offer ends", () => {
	expect(toTransferOfferLines(offerableTopics, OFFERED_AT)).toEqual([
		"The page moves with its reports, findings and history.",
		"What you paid, your keys, your chats and your notes stay with you.",
		"You and the followers can still read Performance, Code Quality and Tech Stack.",
		"You and the followers can no longer open Security.",
		"The first full read counts until October 28, 2026.",
		"The offer ends on October 28, 2026.",
	])
})

test("a private repository closes every Inspection, and an offer lasts at most 30 days", () => {
	// a full read that counts for longer than 30 days doesn't extend the offer
	const privateRepositoryTopics = offerableTopics.slice(0, 2).map((offerableTopic) => ({
		...offerableTopic,
		fullReadExpiresAt: "2026-12-20T09:00:00.000Z",
		isKeptOpen: false,
	}))
	const offerLines = toTransferOfferLines(privateRepositoryTopics, OFFERED_AT)
	expect(offerLines).toContain("You and the followers can no longer open Performance and Code Quality.")
	expect(offerLines.filter((offerLine) => offerLine.includes("still read"))).toEqual([])
	expect(offerLines.slice(-2)).toEqual([
		"The first full read counts until December 20, 2026.",
		"The offer ends on October 31, 2026.",
	])
})

test("full reads that end on different days show the first end date, and a full read that is too old is named", () => {
	// Performance's full read ends first, and Code Quality has no full read that still counts
	const [performanceTopic, qualityTopic, upgradesTopic] = offerableTopics
	const offerLines = toTransferOfferLines(
		[
			{ ...upgradesTopic!, fullReadExpiresAt: "2026-11-02T09:00:00.000Z" },
			{ ...performanceTopic!, fullReadExpiresAt: "2026-10-20T09:00:00.000Z" },
			{ ...qualityTopic!, fullReadExpiresAt: null },
		],
		OFFERED_AT,
	)
	expect(offerLines.slice(-3)).toEqual([
		"The first full reads count at least until October 20, 2026.",
		"The last full read of Code Quality is too old, so the next inspection reads everything.",
		"The offer ends on October 20, 2026.",
	])
})

test("an open offer names its recipient, its Inspections, its end date, and an email address to verify first", () => {
	expect(OFFERED_STORY_TRANSFER.openOffers.map(toOpenOfferLines)).toEqual([
		["Offered to jo.", "Performance, Code Quality, Tech Stack and Security", "The offer ends on October 28, 2026."],
	])
	expect(UNVERIFIED_EMAIL_STORY_TRANSFER.openOffers.map(toOpenOfferLines)[0]).toContain(
		"jo has to verify jo@example.com first.",
	)
	expect(PARTLY_OFFERED_STORY_TRANSFER.openOffers.map(toOpenOfferLines)[0]?.slice(0, 2)).toEqual([
		`Offered to ${TRANSFER_STORY_RECIPIENT_EMAIL}.`,
		"Tech Stack",
	])
})

test("every refusal has its own sentence", () => {
	const refusalLines = transferOfferRefusals.map((offerRefusal) => TRANSFER_OFFER_REFUSAL_LINES[offerRefusal])
	expect(new Set(refusalLines).size).toBe(transferOfferRefusals.length)
	expect(TRANSFER_OFFER_REFUSAL_LINES.limited).toContain("20 offers today")
})
