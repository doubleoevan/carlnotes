// the email that tells the former owner who took the Inspections over, and which of them stay open to the former owner
// a react-email template on the one-link auth-email template. `bun run dev:email` previews it
import { SITE_URL } from "@carlnotes/contracts/site"
import { toNameListText } from "@carlnotes/contracts/text"
import { render } from "@react-email/render"
import type { ReactElement } from "react"
import AuthEmail, { type AuthEmailProps } from "./auth-email"

// the recipient, the repository, and what the former owner can still open
export type TransferAcceptedEmailProps = {
	recipientUsername: string
	// null if the repository isn't public on GitHub. the email then doesn't mention the repository
	repositoryName: string | null
	// the kind names of the Inspections that the former owner follows now. Security is never one of them
	keptOpenInspectionKindNames: string[]
	// the page of the first followed Inspection, or the former owner's Activity page without one
	inspectionOrActivityUrl: string
	appUrl?: string
}

/**
 * Returns the email's subject line.
 */
export function toTransferAcceptedSubject({ recipientUsername, repositoryName }: TransferAcceptedEmailProps): string {
	return repositoryName
		? `${recipientUsername} took over the inspection of ${repositoryName}`
		: `${recipientUsername} took over your inspection`
}

// returns the texts of the email for the shared one-link template
function toAuthEmailProps(props: TransferAcceptedEmailProps): AuthEmailProps {
	const { keptOpenInspectionKindNames, inspectionOrActivityUrl, appUrl } = props
	const formerOwnerAccessNote = keptOpenInspectionKindNames.length
		? `You follow ${toNameListText(keptOpenInspectionKindNames)} now and can still read along.`
		: "You can no longer open it unless they invite you."
	return {
		heading: "Your inspection has a new owner",
		lead: `${toTransferAcceptedSubject(props)}. ${formerOwnerAccessNote} What you paid for it stays in your own history.`,
		buttonLabel: keptOpenInspectionKindNames.length ? "See the inspection" : "See your activity",
		url: inspectionOrActivityUrl,
		closingNote: null,
		appUrl,
	}
}

// apply the one-link template with the texts of the email
export default function TransferAcceptedEmail(props: TransferAcceptedEmailProps): ReactElement {
	return <AuthEmail {...toAuthEmailProps(props)} />
}

// what `bun run dev:email` renders this template with
TransferAcceptedEmail.PreviewProps = {
	recipientUsername: "jo",
	repositoryName: "acme/shop",
	keptOpenInspectionKindNames: ["Performance", "Code Quality", "Tech Stack"],
	inspectionOrActivityUrl: `${SITE_URL}/topics/preview-topic`,
	appUrl: SITE_URL,
} satisfies TransferAcceptedEmailProps

/**
 * Renders the email to an HTML string for sending.
 */
export function renderTransferAcceptedEmail(props: TransferAcceptedEmailProps): Promise<string> {
	return render(<TransferAcceptedEmail {...props} />)
}

/**
 * Renders the same email as plain text, sent with the HTML.
 */
export function renderTransferAcceptedEmailText(props: TransferAcceptedEmailProps): Promise<string> {
	return render(<TransferAcceptedEmail {...props} />, { plainText: true })
}
