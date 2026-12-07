// the confirmation an MCP tool returns with a preview and needs before it writes or spends: a keyed signature over a
// purpose, the exact subject the user saw, and an expiry. the purpose is signed beside the subject, so no signature of
// another purpose under the same secret can match
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { isSameSignature, toAuthSecretSignature } from "@carlnotes/server/hmac"
import { toCanonicalJson } from "../canonicalJson"

// how long a confirmation stays good after its preview
export const SIGNED_CONFIRMATION_LIFETIME_MS = 15 * MINUTE_MS

// what a confirmation is signed for: the purpose, which names the tool's write, and the subject the user saw
type SignedConfirmationOptions = { purpose: string; subject: Record<string, unknown> }

/**
 * Returns a confirmation for the subject under the purpose, good for fifteen minutes.
 */
export function toSignedConfirmation({
	purpose,
	subject,
	now = Date.now(),
}: SignedConfirmationOptions & { now?: number }): string {
	const expiresAt = now + SIGNED_CONFIRMATION_LIFETIME_MS
	return `${expiresAt}.${signSubject({ purpose, subject }, expiresAt)}`
}

/**
 * Returns whether a confirmation was signed for this subject under this purpose and has not expired. A missing,
 * altered, malformed, or expired confirmation confirms nothing.
 */
export function isSignedConfirmation({
	purpose,
	subject,
	confirmation,
	now = Date.now(),
}: SignedConfirmationOptions & { confirmation: string | undefined; now?: number }): boolean {
	// the expiry and the signature, with no other part
	const [expiry, signature, extra] = (confirmation ?? "").split(".")
	const expiresAt = toExpiresAt(expiry)
	if (extra !== undefined || !signature || expiresAt === null || expiresAt <= now) {
		return false
	}

	// the signature over the subject as it is now
	return isSameSignature({ expectedSignature: signSubject({ purpose, subject }, expiresAt), signature })
}

// the expiry a confirmation starts with, or null if it is not written as the whole number it reads
function toExpiresAt(expiry: string | undefined): number | null {
	const expiresAt = Number(expiry)
	return expiry === String(expiresAt) && Number.isSafeInteger(expiresAt) ? expiresAt : null
}

// the keyed signature over the purpose, the subject, and the expiry
function signSubject({ purpose, subject }: SignedConfirmationOptions, expiresAt: number): string {
	return toAuthSecretSignature({
		value: toCanonicalJson({ purpose, ...subject, expiresAt }),
		purpose,
		encoding: "base64url",
	})
}
