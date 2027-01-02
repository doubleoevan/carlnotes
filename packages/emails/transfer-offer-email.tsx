// the email of a Transfer Offer to its recipient, on the one-link auth-email template. `bun run dev:email` previews it
// it shows no issue and never Security's grade, because anybody can forward it
import { SITE_URL } from "@carlnotes/contracts/site"
import { toUtcDateText } from "@carlnotes/contracts/time"
import { render } from "@react-email/render"
import type { ReactElement } from "react"
import AuthEmail, { type AuthEmailProps, INVITE_CLOSING_NOTE } from "./auth-email"

// what the email says about a public repository: its name, the grade of each offered Inspection and whether Security
// is offered too. Security has no grade here
export type OfferedRepositorySummary = {
	repositoryName: string
	inspectionGrades: { inspectionKindName: string; gradeText: string }[]
	hasSecurityInspection: boolean
}

// who offers what, to which address, and until when
export type TransferOfferEmailProps = {
	senderUsername: string
	// null if the repository isn't public on GitHub. the email then doesn't mention the repository
	offeredRepository: OfferedRepositorySummary | null
	recipientEmail: string
	offerExpiresAt: Date
	offerUrl: string
	appUrl?: string
}

/**
 * Returns the email's subject line.
 */
export function toTransferOfferSubject({ senderUsername, offeredRepository }: TransferOfferEmailProps): string {
	return offeredRepository
		? `${senderUsername} offers you the inspection of ${offeredRepository.repositoryName}`
		: `${senderUsername} offers you an inspection on CarlNotes`
}

// returns the texts of the email for the shared one-link template
// the inbox shows only the lead sentence, and the body adds the grades below it
function toAuthEmailProps({
	senderUsername,
	offeredRepository,
	recipientEmail,
	offerExpiresAt,
	offerUrl,
	appUrl,
}: TransferOfferEmailProps): AuthEmailProps {
	// write one line with the grades, and one line that says only that Security is included
	const leadSentence = `${senderUsername} ran it on CarlNotes and hands it over to you, with every issue and a prompt that fixes each one.`
	const gradeLine = offeredRepository?.inspectionGrades
		.map(({ inspectionKindName, gradeText }) => `${inspectionKindName} ${gradeText}`)
		.join(" · ")
	const securityInspectionLine = gradeLine
		? "A Security inspection is included. Sign in to see it."
		: "It is a Security inspection. Sign in to see it."
	return {
		heading: offeredRepository
			? `The first full inspection of ${offeredRepository.repositoryName} is done`
			: "The first full inspection is done",
		lead: leadSentence,
		leadContent: (
			<>
				{leadSentence}
				{offeredRepository && <br />}
				{gradeLine && (
					<>
						<br />
						{gradeLine}
					</>
				)}
				{offeredRepository?.hasSecurityInspection && (
					<>
						<br />
						{securityInspectionLine}
					</>
				)}
			</>
		),
		buttonLabel: "See the report",
		url: offerUrl,
		linkNote: `This offer was sent to ${recipientEmail} and ends on ${toUtcDateText(offerExpiresAt)}. Sign up or log in with that address to take it over. It's free, and nothing runs until you start it.`,
		closingNote: INVITE_CLOSING_NOTE,
		appUrl,
	}
}

// apply the one-link template with the texts of the email
export default function TransferOfferEmail(props: TransferOfferEmailProps): ReactElement {
	return <AuthEmail {...toAuthEmailProps(props)} />
}

// what `bun run dev:email` renders this template with
TransferOfferEmail.PreviewProps = {
	senderUsername: "doubleoevan",
	offeredRepository: {
		repositoryName: "acme/shop",
		inspectionGrades: [
			{ inspectionKindName: "Performance", gradeText: "82%" },
			{ inspectionKindName: "Code Quality", gradeText: "91%" },
			{ inspectionKindName: "Tech Stack", gradeText: "74%" },
		],
		hasSecurityInspection: true,
	},
	recipientEmail: "jo@example.com",
	offerExpiresAt: new Date("2027-01-30T12:00:00Z"),
	offerUrl: `${SITE_URL}/invite/transfer-preview-token`,
	appUrl: SITE_URL,
} satisfies TransferOfferEmailProps

/**
 * Renders the email to an HTML string for sending.
 */
export function renderTransferOfferEmail(props: TransferOfferEmailProps): Promise<string> {
	return render(<TransferOfferEmail {...props} />)
}

/**
 * Renders the same email as plain text, sent with the HTML.
 */
export function renderTransferOfferEmailText(props: TransferOfferEmailProps): Promise<string> {
	return render(<TransferOfferEmail {...props} />, { plainText: true })
}
