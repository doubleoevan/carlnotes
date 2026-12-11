// the signed-in account on each request, and the checks a route puts in front of its handler
import type { NextFunction, Request, Response } from "express"
import { query } from "./db"

// what the session stores
declare module "express-session" {
	interface SessionData {
		accountId: number
		csrfToken: string
	}
}

// refuse a request with no signed-in account
export function requireSession(request: Request, response: Response, next: NextFunction): void {
	if (request.session.accountId === undefined) {
		response.status(401).json({ error: "sign in first" })
		return
	}
	next()
}

// refuse an account that is not an admin, reading its role on each request
export async function requireAdmin(request: Request, response: Response, next: NextFunction): Promise<void> {
	const [account] = await query<{ role: string }>("select role from accounts where id = $1", [
		request.session.accountId,
	])
	if (account?.role !== "admin") {
		response.status(403).json({ error: "admins only" })
		return
	}
	next()
}
