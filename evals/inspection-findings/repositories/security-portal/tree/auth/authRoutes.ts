// sign-in, sign-out and password reset
import { type Request, Router } from "express"
import { rateLimit } from "express-rate-limit"
import { query } from "../server/db"
import { enqueueJob } from "../server/jobs"
import { hashPassword, verifyPassword } from "./passwords"
import { createResetToken, useResetToken } from "./resetTokens"

const MIN_PASSWORD_LENGTH = 12

// every auth route allows 20 requests from one address in 15 minutes
export const authRouter = Router()
authRouter.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 }))

// sign in with an email and a password, in a new session
authRouter.post("/sign-in", async (request, response) => {
	const { email, password } = request.body
	if (typeof email !== "string" || typeof password !== "string") {
		response.status(400).json({ error: "an email and a password are required" })
		return
	}

	// the account, if the password matches its stored hash
	const [account] = await query<{ id: number; password_hash: string }>(
		"select id, password_hash from accounts where email = $1",
		[email.toLowerCase()],
	)
	if (!account || !verifyPassword(password, account.password_hash)) {
		response.status(401).json({ error: "the email or the password is wrong" })
		return
	}

	// a new session id, so an id set before sign-in never carries the account
	await regenerateSession(request)
	request.session.accountId = account.id
	response.json({ accountId: account.id })
})

// end the session
authRouter.post("/sign-out", async (request, response) => {
	await new Promise<void>((resolve, reject) => {
		request.session.destroy((error) => (error ? reject(error) : resolve()))
	})
	response.clearCookie("portal.sid").status(204).end()
})

// queue a reset email, sending the same response whether or not the email has an account
authRouter.post("/password-reset", async (request, response) => {
	const email = typeof request.body.email === "string" ? request.body.email.toLowerCase() : ""
	const [account] = await query<{ id: number }>("select id from accounts where email = $1", [email])

	// the mail service sends the link with the token
	if (account) {
		const token = await createResetToken(account.id)
		await enqueueJob("reset_email", { email, token })
	}
	response.status(202).end()
})

// set a new password with a reset token, and end every session of the account
authRouter.post("/password-reset/confirm", async (request, response) => {
	const { token, password } = request.body
	if (typeof token !== "string" || typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
		response.status(400).json({ error: `a token and a password of at least ${MIN_PASSWORD_LENGTH} characters` })
		return
	}

	// the token is used once, and only before it expires
	const accountId = await useResetToken(token)
	if (accountId === null) {
		response.status(400).json({ error: "the reset link has expired" })
		return
	}

	// the new hash, and no session left signed in with the old password
	await query("update accounts set password_hash = $1 where id = $2", [hashPassword(password), accountId])
	await query("delete from sessions where sess->>'accountId' = $1", [String(accountId)])
	response.status(204).end()
})

// replace the session with a new one
function regenerateSession(request: Request): Promise<void> {
	return new Promise((resolve, reject) => {
		request.session.regenerate((error) => (error ? reject(error) : resolve()))
	})
}
