// the Better Auth request hooks and provider profile mappers: the breach check, a user's daily count of email changes,
// and the canonical address before a credential request, the sign-in and app connection reports after one, where a
// request came from, and the Google and GitHub profiles

import type { AnalyticsEntryPoint } from "@carlnotes/contracts/analyticsEvents"
import { toClientTelemetry } from "@carlnotes/contracts/clientTelemetry"
import { toCanonicalEmail } from "@carlnotes/contracts/emails"
import { MOBILE_APP_SCHEME_ORIGIN } from "@carlnotes/contracts/mobileApp"
import { SITE_URL } from "@carlnotes/contracts/site"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { toProviderUsername } from "@carlnotes/contracts/usernames"
import { countRateLimitHit } from "@carlnotes/db/redisRateLimits"
import { trackBotEvent, trackEvent, trackVisitorEvent } from "@carlnotes/server/analytics"
import { APIError } from "better-auth"
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api"
import { loadOAuthClientName } from "./mcp/oauthClientNames"
import { isBreachedPassword } from "./passwords"

// Apple's sign-in server. this url is the client secret's audience and the origin of Apple's posted callback
export const APPLE_ID_ORIGIN = "https://appleid.apple.com"

// the better auth endpoint path for password signup, the only path the gate cookie is required on
export const PASSWORD_SIGNUP_PATH = "/sign-up/email"

// the better auth endpoint path for a change of email, and how many changes one user may ask for in a day
const CHANGE_EMAIL_PATH = "/change-email"
export const DAILY_CHANGE_EMAIL_LIMIT = 5

// the paths that set a password, the only ones the breach check runs on
const PASSWORD_SETTING_PATHS = new Set([PASSWORD_SIGNUP_PATH, "/reset-password", "/change-password", "/set-password"])

// the paths whose body includes an address that better auth looks up a user by or stores
const EMAIL_BODY_PATHS = new Set([PASSWORD_SIGNUP_PATH, "/sign-in/email", "/request-password-reset", CHANGE_EMAIL_PATH])

// the path the Expo plugin's authorization proxy serves, and the oauth hosts it may send a browser to
const EXPO_AUTHORIZATION_PROXY_PATH = "/expo-authorization-proxy"
const OAUTH_AUTHORIZATION_ORIGINS = new Set(["https://accounts.google.com", "https://github.com", APPLE_ID_ORIGIN])

// the one path that may name the app's scheme as its redirect, and the fields Better Auth reads a redirect from
const SOCIAL_SIGN_IN_PATH = "/sign-in/social"
const REDIRECT_FIELDS = ["callbackURL", "redirectTo", "errorCallbackURL", "newUserCallbackURL"] as const

/**
 * Runs the proxy and redirect checks, the breach check, a user's daily count of email changes, and the address
 * canonicalization before a credential request.
 */
export const beforeCredentialRequest = createAuthMiddleware(async (context) => {
	rejectUnknownAuthorizationProxy({ path: context.path, query: context.query, headers: context.headers })
	rejectSchemeRedirectOutsideSocialSignIn(context.path, context.body)
	rejectSchemeRedirectOutsideSocialSignIn(context.path, context.query)
	await rejectBreachedPassword(context.path, context.body)

	// count a change of email against the signed-in user's day, by the session that the store holds. a request with no
	// session is left to its endpoint
	const changeEmailSession =
		context.path === CHANGE_EMAIL_PATH ? await getSessionFromCtx(context, { disableCookieCache: true }) : null
	if (changeEmailSession) {
		await rejectChangeEmailPastDailyLimit(changeEmailSession.user.id)
	}
	return toCanonicalEmailBody(context.path, context.body)
})

// what the authorization proxy check reads from a request
type AuthorizationProxyRequest = {
	path: string
	query: Record<string, unknown> | undefined
	headers: Headers | undefined
}

/**
 * Rejects an authorization proxy request whose url is not a provider's sign-in page, or that a signed-in browser sends.
 * The proxy sets the oauth state cookie from its url, which only the app's own browser sign-in may do.
 */
export function rejectUnknownAuthorizationProxy({ path, query, headers }: AuthorizationProxyRequest): void {
	if (path !== EXPO_AUTHORIZATION_PROXY_PATH) {
		return
	}

	// the url must be a provider's sign-in page
	const authorizationUrl = typeof query?.authorizationURL === "string" ? toUrl(query.authorizationURL) : null
	if (!authorizationUrl || !OAUTH_AUTHORIZATION_ORIGINS.has(authorizationUrl.origin)) {
		throw new APIError("FORBIDDEN", { message: "the authorization url is not a provider's sign-in page" })
	}

	// a browser that holds a session is not the app's sign-in browser
	if (headers?.get("cookie")?.includes("session_token")) {
		throw new APIError("FORBIDDEN", { message: "a signed-in browser cannot start a proxied sign-in" })
	}
}

/**
 * Rejects a redirect to the app's scheme on any path but the social sign-in, whose callback the app opens itself. Any
 * installed app can claim a scheme, so a reset link or a verification must never open one. The fields are a request's
 * body or its query, which a verification link's callback comes in.
 */
export function rejectSchemeRedirectOutsideSocialSignIn(
	path: string,
	fields: Record<string, unknown> | undefined,
): void {
	if (path === SOCIAL_SIGN_IN_PATH || !fields) {
		return
	}

	// any redirect field that names the scheme is rejected
	for (const redirectField of REDIRECT_FIELDS) {
		const redirectUrl = fields[redirectField]
		if (typeof redirectUrl === "string" && redirectUrl.toLowerCase().startsWith(MOBILE_APP_SCHEME_ORIGIN)) {
			throw new APIError("FORBIDDEN", { message: `${redirectField} may not open the app from ${path}` })
		}
	}
}

// a url parsed, or null if the text is not one
function toUrl(urlText: string): URL | null {
	try {
		return new URL(urlText)
	} catch {
		return null
	}
}

function isCompletedAuthRequest(
	authPath: string,
	authResult: unknown,
	authResponseHeaders: Headers | undefined,
	hasNewSession: boolean,
): boolean {
	// distinguish a response from a redirect thrown by Better Auth
	if (authResult instanceof Response) {
		return (
			authResult.ok ||
			isCompletedAuthRedirect(authPath, authResult.status, authResult.headers.get("location"), hasNewSession)
		)
	}

	// check the status of a thrown redirect without exposing its location
	if (authResult instanceof Error) {
		const redirectStatus = "statusCode" in authResult ? authResult.statusCode : null
		return isCompletedAuthRedirect(
			authPath,
			redirectStatus,
			authResponseHeaders?.get("location") ?? null,
			hasNewSession,
		)
	}
	return true
}

// recognize the redirect returned by a Response or thrown by a Better Auth endpoint
function isCompletedAuthRedirect(
	authPath: string,
	redirectStatus: unknown,
	redirectLocation: string | null,
	hasNewSession: boolean,
): boolean {
	if (typeof redirectStatus !== "number" || redirectStatus < 300 || redirectStatus >= 400 || !redirectLocation) {
		return false
	}

	// exclude failed callbacks before accepting an existing session
	if (!URL.canParse(redirectLocation, SITE_URL)) {
		return false
	}
	const authRedirectUrl = new URL(redirectLocation, SITE_URL)
	if (authRedirectUrl.searchParams.has("error")) {
		return false
	}

	// count verification and authorized redirects without requiring a new session
	if (authPath === "/verify-email") {
		return true
	}
	// accept signed consent and successful authorization code callbacks
	if (authPath === "/oauth2/authorize") {
		if (authRedirectUrl.pathname === "/mcp/consent") {
			return Boolean(authRedirectUrl.searchParams.get("sig"))
		}
		return authRedirectUrl.pathname !== "/login" && Boolean(authRedirectUrl.searchParams.get("code"))
	}
	return hasNewSession
}

/**
 * Reports a sign-in's method, and an app's connection once it trades its code for a token, after a request.
 */
export const afterAuthRequest = createAuthMiddleware(async (authHookContext) => {
	// report a new session by the path that made it: the password form, the oauth provider in the callback, or the
	// provider whose ID token the app posted
	const newSession = authHookContext.context.newSession
	if (
		!isCompletedAuthRequest(
			authHookContext.path,
			authHookContext.context.returned,
			authHookContext.context.responseHeaders,
			Boolean(newSession),
		)
	) {
		return
	}

	// attribute the completed request to its session when available
	recordAuthAction(authHookContext.path, newSession?.user.id ?? authHookContext.context.session?.user.id)
	const loginMethod = toLoginMethod(authHookContext.path, authHookContext.body)
	if (newSession && loginMethod) {
		trackEvent("login_completed", newSession.user.id, {
			plan: (newSession.user as { plan?: string }).plan ?? "free",
			...toClientTelemetry((headerName) => authHookContext.headers?.get(headerName)),
			entryPoint: toEntryPoint(authHookContext.headers, authHookContext.body),
			method: loginMethod,
		})
	}

	// report an app's authorization once it trades its code for a token. a refresh reports nothing
	const requestBody =
		authHookContext.body instanceof FormData ? Object.fromEntries(authHookContext.body.entries()) : authHookContext.body
	const clientId = typeof requestBody?.client_id === "string" ? requestBody.client_id : null
	if (authHookContext.path !== "/oauth2/token" || requestBody?.grant_type !== "authorization_code" || !clientId) {
		return
	}
	// name the app by its registration. an unregistered client gets no token, and an unnamed one has no name to report
	const clientName = await loadOAuthClientName(clientId)
	if (!clientName) {
		return
	}
	// report the connection by the app's registered name
	trackBotEvent("mcp_connected", clientName, { entryPoint: "mcp", clientName })
})

/**
 * Returns the login method a request names: email for the password form, the provider for an oauth callback or for an
 * ID token the app posted, or null for any other request.
 */
export function toLoginMethod(path: string, body: Record<string, unknown> | undefined): string | null {
	// the password form
	if (path === "/sign-in/email") {
		return "email"
	}

	// the provider whose ID token the app posted. a browser's social sign-in reports from its callback instead
	if (path === "/sign-in/social" && body?.idToken !== undefined) {
		return typeof body.provider === "string" ? body.provider : null
	}

	// the provider in an oauth callback
	return path.startsWith("/callback/") ? (path.split("/")[2] ?? null) : null
}

/**
 * Returns where a request came from: the mobile app if it sent the Expo origin header or an ID token, which the Expo
 * client sends without the header, else the web.
 */
export function toEntryPoint(
	headers: Headers | undefined,
	body: Record<string, unknown> | undefined,
): AnalyticsEntryPoint {
	return headers?.has("expo-origin") || body?.idToken !== undefined
		? "mobile"
		: toClientTelemetry((name) => headers?.get(name)).entryPoint
}

// reject a breached password
async function rejectBreachedPassword(path: string, body: Record<string, unknown> | undefined): Promise<void> {
	const password = body?.newPassword ?? body?.password
	if (!PASSWORD_SETTING_PATHS.has(path) || typeof password !== "string") {
		return
	}
	if (await isBreachedPassword(password)) {
		throw new APIError("BAD_REQUEST", {
			message: "That password has appeared in a data breach. Pick one you haven't used elsewhere.",
		})
	}
}

/**
 * Counts one change of email against the user's UTC day, and rejects the request once the count is past the daily
 * limit. The count is by user alone, whichever address the request comes from.
 */
export async function rejectChangeEmailPastDailyLimit(userId: string): Promise<void> {
	// count the change in the user's rate limit window for today, and reject it past the daily limit
	const isWithinDailyLimit = await countRateLimitHit({
		key: `change-email:${toUtcDay(new Date())}:${userId}`,
		rateLimitWindowMs: DAY_MS,
		limit: DAILY_CHANGE_EMAIL_LIMIT,
	})
	if (!isWithinDailyLimit) {
		throw new APIError("TOO_MANY_REQUESTS", {
			message: "That's too many email changes for one day. Try again tomorrow.",
		})
	}
}

// the request body with its email address canonicalized
function toCanonicalEmailBody(
	path: string,
	body: Record<string, unknown> | undefined,
): { context: { body: Record<string, unknown> } } | undefined {
	if (!EMAIL_BODY_PATHS.has(path) || !body) {
		return undefined
	}
	// sign-up and sign-in name this field "email", while a change of address names the field "newEmail"
	const emailField = typeof body.newEmail === "string" ? "newEmail" : "email"
	const email = body[emailField]
	if (typeof email !== "string") {
		return undefined
	}
	return { context: { body: { ...body, [emailField]: toCanonicalEmail(email) } } }
}

/**
 * Returns a provider profile's address in its canonical form.
 */
export function toCanonicalProfileEmail(profile: { email?: string | null }): { email?: string } {
	return profile.email ? { email: toCanonicalEmail(profile.email) } : {}
}

/**
 * Returns a GitHub profile's canonical address and its handle as the proposed signup username.
 */
export function toGithubProfileUser(profile: { email?: string | null; login: string }): {
	email?: string
	username?: string
} {
	const providerUsername = toProviderUsername(profile.login)
	return { ...toCanonicalProfileEmail(profile), ...(providerUsername ? { username: providerUsername } : {}) }
}

// record authentication actions even when the response omits the account
function recordAuthAction(authPath: string, userId?: string): void {
	const publicAuthEventsByPath = {
		"/request-password-reset": "password_reset_requested",
		"/reset-password": "password_reset_completed",
		"/verify-email": "email_verified",
		"/change-email": "email_change_requested",
		"/oauth2/authorize": "oauth_operation_completed",
		"/oauth2/token": "oauth_operation_completed",
		"/oauth2/consent": "oauth_operation_completed",
		"/oauth2/revoke": "oauth_operation_completed",
		"/oauth2/register": "oauth_operation_completed",
	} as const
	const accountAuthEventsByPath = {
		"/update-user": "account_updated",
		"/change-password": "password_changed",
		"/set-password": "password_changed",
	} as const

	// attribute public actions to the account or visitor
	if (Object.hasOwn(publicAuthEventsByPath, authPath)) {
		const authEvent = publicAuthEventsByPath[authPath as keyof typeof publicAuthEventsByPath]
		if (userId) {
			trackEvent(authEvent, userId, { entryPoint: "api" })
		} else {
			trackVisitorEvent(authEvent, { entryPoint: "api" })
		}
	}

	// require an account for changes to its settings
	if (userId && Object.hasOwn(accountAuthEventsByPath, authPath)) {
		trackEvent(accountAuthEventsByPath[authPath as keyof typeof accountAuthEventsByPath], userId, { entryPoint: "api" })
	}
}
