// the inspection notice's send, outside the previewable template. it goes to the owner's address whatever their
// Subscription's email setting, with no unsubscribe header, and takes its slot from the shared rate limit
import { type ResendCallResult, sendIdempotentEmailCall } from "./email"
import {
	type InspectionNoticeEmailProps,
	renderInspectionNoticeEmail,
	renderInspectionNoticeEmailText,
	toInspectionNoticeSubject,
} from "./inspection-notice-email"

// what a send needs: the id that names this one notice, the owner's address, the repository, the Topic's page, and the
// notice
export type SendInspectionNoticeEmailOptions = Required<InspectionNoticeEmailProps> & {
	deliveryId: string
	to: string
}

/**
 * Sends one inspection notice to an inspection Topic's owner under one stable delivery key, so a retry sends no second
 * copy, and returns Resend's result.
 */
export async function sendInspectionNoticeEmail({
	deliveryId,
	to,
	...inspectionNoticeEmailProps
}: SendInspectionNoticeEmailOptions): Promise<ResendCallResult> {
	// the HTML and its plain-text version, rendered from the same props
	const [emailContent, plainTextContent] = await Promise.all([
		renderInspectionNoticeEmail(inspectionNoticeEmailProps),
		renderInspectionNoticeEmailText(inspectionNoticeEmailProps),
	])
	return sendIdempotentEmailCall({
		deliveryId,
		hasStableKey: true,
		messages: [
			{
				to,
				subject: toInspectionNoticeSubject(inspectionNoticeEmailProps),
				emailContent,
				plainTextContent,
				emailKind: "inspection-notice",
			},
		],
	})
}
