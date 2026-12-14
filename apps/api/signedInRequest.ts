// whether a page request is signed in, read once per request: its session cookie has to name a session that Better
// Auth's session lookup still finds, so a missing, malformed, expired, or forged cookie is a visitor's

import { withTimeLimit } from "@carlnotes/contracts/time"
import { memoizeInRequest } from "@carlnotes/db/requestMemo"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { getSessionCookie } from "better-auth/cookies"
import { auth } from "./auth"

// how long a page request waits for its session lookup before it counts as a visitor's
const SESSION_LOOKUP_TIME_LIMIT_MS = 1000

/**
 * Returns whether the request's session cookie names a valid session.
 * A request with no session cookie is a visitor's without a lookup. Otherwise the api's own session lookup reads the
 * session, from Redis first, without refreshing it, once per request. A lookup that fails or passes its time limit is
 * reported by its error's name, which leaves the token out, and counts as a visitor's, so the page still renders.
 */
export function isSignedInRequest(request: Request): Promise<boolean> {
	// no cookie, no lookup
	if (!getSessionCookie(request)) {
		return Promise.resolve(false)
	}

	// one lookup per request, which the page limiter and the render limit share
	return memoizeInRequest("signed-in-request", async () => {
		const sessionLookup = auth.api.getSession({ headers: request.headers, query: { disableRefresh: true } })
		const session = await withTimeLimit({
			work: sessionLookup,
			timeLimitMs: SESSION_LOOKUP_TIME_LIMIT_MS,
			toError: () => new Error("the session lookup timed out"),
		}).catch((error: unknown) => {
			reportErrorName(error, "page-render")
			return null
		})
		return Boolean(session)
	})
}
