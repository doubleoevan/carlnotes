import { isSameSignature, toAuthSecretSignature } from "@carlnotes/server/hmac"

// The return proves navigation intent only. Authorization always reads the current subscription.
function signIntent(userId: string, expires: string): string {
	return toAuthSecretSignature({
		purpose: "private inspection return",
		value: JSON.stringify(["private-inspection", userId, expires]),
		encoding: "base64url",
	})
}
export function createPrivateInspectionIntent(userId: string): string {
	// sign a time-limited intent
	const expires = String(Date.now() + 60 * 60 * 1000)
	return `${expires}.${signIntent(userId, expires)}`
}
// validate the encoded fields
export function isValidPrivateInspectionIntent(userId: string, intent?: string): boolean {
	const [expires, signature, extra] = intent?.split(".") ?? []
	if (!expires || !signature || extra !== undefined || !/^\d+$/.test(expires) || Number(expires) <= Date.now()) {
		return false
	}
	return isSameSignature({ signature, expectedSignature: signIntent(userId, expires) })
}
