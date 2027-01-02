// the two emails of a Topic Transfer, for a public repository and for one that isn't public
import { expect, test } from "bun:test"
import {
	renderTransferAcceptedEmail,
	renderTransferAcceptedEmailText,
	type TransferAcceptedEmailProps,
	toTransferAcceptedSubject,
} from "./transfer-accepted-email"
import {
	renderTransferOfferEmail,
	renderTransferOfferEmailText,
	type TransferOfferEmailProps,
	toTransferOfferSubject,
} from "./transfer-offer-email"

// an offer of three graded Inspections and Security
const offerEmailProps: TransferOfferEmailProps = {
	senderUsername: "doubleoevan",
	offeredRepository: {
		repositoryName: "acme/shop",
		inspectionGrades: [
			{ inspectionKindName: "Performance", gradeText: "82%" },
			{ inspectionKindName: "Tech Stack", gradeText: "9 open issues" },
		],
		hasSecurityInspection: true,
	},
	recipientEmail: "jo@example.com",
	offerExpiresAt: new Date("2027-01-30T12:00:00Z"),
	offerUrl: "https://carlnotes.com/invite/transfer-token",
	appUrl: "https://carlnotes.com",
}

// a takeover after which the former owner follows two Inspections
const acceptedEmailProps: TransferAcceptedEmailProps = {
	recipientUsername: "jo",
	repositoryName: "acme/shop",
	keptOpenInspectionKindNames: ["Performance", "Tech Stack"],
	inspectionOrActivityUrl: "https://carlnotes.com/topics/topic-1",
	appUrl: "https://carlnotes.com",
}

test("the offer names the repository, its grades, the end date and the address", async () => {
	expect(toTransferOfferSubject(offerEmailProps)).toBe("doubleoevan offers you the inspection of acme/shop")

	// expect the same facts in the html and in the plain text
	for (const emailText of [
		await renderTransferOfferEmail(offerEmailProps),
		await renderTransferOfferEmailText(offerEmailProps),
	]) {
		expect(emailText).toMatch(/first full inspection of acme\/shop is done/i)
		expect(emailText).toContain("Performance 82% · Tech Stack 9 open issues")
		expect(emailText).toContain("A Security inspection is included. Sign in to see it.")

		// expect the end date, the recipient's address and the link of the offer
		expect(emailText).toContain("ends on January 30, 2027")
		expect(emailText).toContain("jo@example.com")
		expect(emailText).toContain("https://carlnotes.com/invite/transfer-token")
	}
})

test("an offer of Security alone names no grade", async () => {
	const emailText = await renderTransferOfferEmailText({
		...offerEmailProps,
		offeredRepository: { repositoryName: "acme/shop", inspectionGrades: [], hasSecurityInspection: true },
	})
	expect(emailText).toContain("It is a Security inspection. Sign in to see it.")
	expect(emailText).not.toContain("%")
})

test("an offer without a public repository says nothing about the repository", async () => {
	const privateRepositoryProps = { ...offerEmailProps, offeredRepository: null }
	expect(toTransferOfferSubject(privateRepositoryProps)).toBe("doubleoevan offers you an inspection on CarlNotes")
	const emailText = await renderTransferOfferEmailText(privateRepositoryProps)
	expect(emailText).toMatch(/first full inspection is done/i)
	expect(emailText).not.toMatch(/acme|shop|%|Performance|Security/)
})

test("the former owner reads who took the Inspections over and which ones stay open", async () => {
	expect(toTransferAcceptedSubject(acceptedEmailProps)).toBe("jo took over the inspection of acme/shop")
	const acceptedEmailHtml = await renderTransferAcceptedEmail(acceptedEmailProps)
	expect(acceptedEmailHtml).toContain("You follow Performance and Tech Stack now and can still read along.")
	expect(acceptedEmailHtml).toContain("https://carlnotes.com/topics/topic-1")

	// the former owner follows no Inspection, and the repository isn't public
	const propsWithoutOpenInspection = {
		...acceptedEmailProps,
		repositoryName: null,
		keptOpenInspectionKindNames: [],
	}
	expect(toTransferAcceptedSubject(propsWithoutOpenInspection)).toBe("jo took over your inspection")
	const emailText = await renderTransferAcceptedEmailText(propsWithoutOpenInspection)
	expect(emailText).toContain("You can no longer open it unless they invite you.")
	expect(emailText).not.toMatch(/acme|shop|follow/)
})
