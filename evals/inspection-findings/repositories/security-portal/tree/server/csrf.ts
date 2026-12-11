// the CSRF check: a token per session that every state-changing request sends back in a header
import { randomBytes, timingSafeEqual } from "node:crypto"
import type { NextFunction, Request, Response } from "express"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

// the session's token, created on first read
export function readCsrfToken(request: Request): string {
	request.session.csrfToken ??= randomBytes(32).toString("base64url")
	return request.session.csrfToken
}

// refuse a state-changing request whose header does not match the session's token
export function requireCsrfToken(request: Request, response: Response, next: NextFunction): void {
	if (SAFE_METHODS.has(request.method)) {
		next()
		return
	}

	// compare in constant time, and refuse a session that has no token yet
	const expectedToken = Buffer.from(request.session.csrfToken ?? "")
	const sentToken = Buffer.from(request.get("x-csrf-token") ?? "")
	const isMatch =
		expectedToken.length > 0 && expectedToken.length === sentToken.length && timingSafeEqual(expectedToken, sentToken)

	// a wrong token ends the request
	if (!isMatch) {
		response.status(403).json({ error: "the CSRF token is missing or wrong" })
		return
	}
	next()
}
