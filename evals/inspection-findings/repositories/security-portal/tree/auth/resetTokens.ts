// password reset tokens: created for an account, stored as a hash, and used once before they expire
import { createHash } from "node:crypto"
import { query } from "../server/db"

const RESET_TOKEN_MINUTES = 30

// create a reset token for an account, and store its hash with an expiry
export async function createResetToken(accountId: number): Promise<string> {
	const token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
	await query(
		"insert into reset_tokens (account_id, token_hash, expires_at) values ($1, $2, now() + make_interval(mins => $3))",
		[accountId, toTokenHash(token), RESET_TOKEN_MINUTES],
	)
	return token
}

// the account of an unused token that has not expired, marking the token used
export async function useResetToken(token: string): Promise<number | null> {
	const [resetToken] = await query<{ account_id: number }>(
		`update reset_tokens set used_at = now()
		 where token_hash = $1 and used_at is null and expires_at > now()
		 returning account_id`,
		[toTokenHash(token)],
	)
	return resetToken?.account_id ?? null
}

// a token is stored as its sha256
function toTokenHash(token: string): string {
	return createHash("sha256").update(token).digest("hex")
}
