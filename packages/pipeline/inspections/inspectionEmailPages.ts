import { readRedisJson, saveRedisJson } from "@carlnotes/db/redis"
import { isSendableAddress, RESEND_BATCH_LIMIT, reportDroppedAddresses } from "@carlnotes/emails/email"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { loadPlannedRecipientPage } from "../notify"

export const INSPECTION_EMAIL_RETRY_MS = 24 * 60 * 60 * 1000
export type InspectionEmailRecipient = { userId: string; email: string }
type RecipientPages = { planId: string; pageCount: number }
type RecipientPage = { recipients: InspectionEmailRecipient[]; afterUserId: string; nextUserId: string }

// Continue deliveries frozen before subscriber pagination using their original offsets.
export type InspectionEmailPlan = { recipients: InspectionEmailRecipient[] } | RecipientPages

function inspectionRecipientPageKey(planId: string, page: number): string {
	return `inspection-email:page:${planId}:${page}`
}

// Publish the plan ID only after all its encrypted pages have been saved.
export async function planInspectionRecipients(inspectionId: string, topicId: string): Promise<RecipientPages | null> {
	const planId = crypto.randomUUID()
	let afterUserId = ""
	let pageCount = 0
	let droppedAddressCount = 0
	let hasRecipients = false
	while (true) {
		// Advance over the raw results, including rejected addresses.
		const subscribers = await loadPlannedRecipientPage({ topicId, inspectionId, afterUserId })
		const nextUserId = subscribers.at(-1)?.userId
		if (nextUserId === undefined) {
			break
		}
		// Refuse a nonadvancing cursor before writing a duplicate page.
		if (nextUserId === afterUserId) {
			throw Error("Subscriber page did not advance")
		}
		const recipients = subscribers.filter((recipient) => isSendableAddress(recipient.email))
		droppedAddressCount += subscribers.length - recipients.length
		hasRecipients ||= recipients.length > 0
		// Give concurrent planners independent, expiring keys. Only the winning copy will be sent.
		const recipientPageKey = inspectionRecipientPageKey(planId, pageCount)
		const encryptedRecipientPage = encryptPrivateText(JSON.stringify({ afterUserId, nextUserId, recipients }))
		await saveRedisJson({ key: recipientPageKey, value: encryptedRecipientPage, ttlMs: INSPECTION_EMAIL_RETRY_MS })
		if ((await readRedisJson<string>(recipientPageKey)) !== encryptedRecipientPage) {
			throw new Error("Inspection recipient page unavailable")
		}
		// Advance only once the encrypted page can be read back.
		afterUserId = nextUserId
		pageCount++
	}
	// Report invalid addresses once without retaining them.
	if (droppedAddressCount) {
		reportDroppedAddresses("inspection", droppedAddressCount)
	}
	return hasRecipients ? { planId, pageCount } : null
}

export async function* inspectionRecipientBatches(plan: InspectionEmailPlan) {
	if ("recipients" in plan) {
		// Preserve the original batch keys of in-flight deliveries.
		for (let start = 0; start < plan.recipients.length; start += RESEND_BATCH_LIMIT) {
			yield { batchStart: start, batch: plan.recipients.slice(start, start + RESEND_BATCH_LIMIT) }
		}
		return
	}
	// Reject a missing page instead of shifting later addresses into an attempted batch.
	let afterUserId = ""
	for (let index = 0; index < plan.pageCount; index++) {
		const encrypted = await readRedisJson<string>(inspectionRecipientPageKey(plan.planId, index))
		const decryptedRecipientPage = encrypted && decryptPrivateText(encrypted)
		const page: RecipientPage | null = decryptedRecipientPage ? JSON.parse(decryptedRecipientPage) : null
		if (!page || page.afterUserId !== afterUserId || page.recipients.length > RESEND_BATCH_LIMIT) {
			throw new Error("Inspection recipient page unavailable")
		}
		// Maintain the page offset even when every address on a page was invalid.
		afterUserId = page.nextUserId
		if (page.recipients.length) {
			yield { batchStart: index * RESEND_BATCH_LIMIT, batch: page.recipients }
		}
	}
}
