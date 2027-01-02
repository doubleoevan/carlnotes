// the JSON endpoints the ui fetches, served under /api by the basePath

import { signupGatePayload } from "@carlnotes/contracts/payloads"
import { GATE_COOKIE_NAME } from "@carlnotes/contracts/signupGate"
import { zValidator } from "@hono/zod-validator"
import { isAPIError } from "better-auth/api"
import { Hono } from "hono"
import { except } from "hono/combine"
import { getCookie } from "hono/cookie"
import { activityRoute } from "./activity"
import { adminRoute } from "./admin"
import { adminBlocksRoute } from "./adminBlocks"
import { appSignupGateRoute } from "./appSignupGate"
import { auth, MCP_RESOURCE_URL } from "./auth"
import { AVATAR_UPLOAD_PATH, avatarsRoute, TEAM_AVATAR_UPLOAD_PATH } from "./avatarsRoute"
import { badgesRoute } from "./badges"
import { billingRoute } from "./billingRoute"
import { defaultBodyLimit } from "./bodyLimit"
import { chatAttachmentsRoute } from "./chat/attachments"
import { NEW_TOPIC_CHAT_PATH, privateChatRoute, TEAM_CHAT_PATH, TOPIC_CHAT_PATH } from "./chat/privateChat"
import { chatRoomRoute, TEAM_ROOM_PATH, TOPIC_ROOM_PATH } from "./chat/roomRoute"
import { VOICE_TRANSCRIPTION_PATH, voiceRoute } from "./chat/voiceRoute"
import { countsRoute } from "./counts/countsRoute"
import type { AppEnv } from "./currentUser"
import { dashboardsRoute } from "./dashboard/dashboardsRoute"
import { platformDashboardRoute } from "./dashboard/platformDashboardRoute"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "./edgeCache"
import { homeRoute } from "./home/homeRoute"
import { fixPromptRoute } from "./inspection/fixPromptRoute"
import { githubAppRoute } from "./inspection/githubAppRoute"
import { inspectionConnectionRoute } from "./inspection/inspectionConnectionRoute"
import { inspectionFindingsRoute } from "./inspection/inspectionFindingsRoute"
import { inspectionReportCardRoute } from "./inspection/inspectionReportCardRoute"
import { inspectionRepositoryRoute } from "./inspection/inspectionRepositoryRoute"
import { inspectionsRoute } from "./inspection/inspectionsRoute"
import { invitesRoute } from "./invite/invites"
import { receivedInvitesRoute } from "./invite/receivedInvites"
import { userInvitesRoute } from "./invite/userInvites"
import { mcpClientsRoute } from "./mcp/server"
import { newsRoute } from "./news/newsRoute"
import { recentUpdatesVideoRoute } from "./news/recentUpdatesVideoRoute"
import { noteCommentsRoute } from "./note/noteComments"
import { NOTE_BODY_PATH, notesRoute } from "./note/notes"
import { aiAgentAccountsRoute } from "./personalSources/aiAgentAccountsRoute"
import { personalSourcesEmailSetupRoute } from "./personalSources/emailSetupRoute"
import { PERSONAL_SOURCES_IMPORT_PATH, personalSourcesImportsRoute } from "./personalSources/importsRoute"
import { personalSourcesInboundRoute } from "./personalSources/inboundRoute"
import { personalSourcesRoute } from "./personalSources/personalSourcesRoute"
import { personalSourcesSendsRoute } from "./personalSources/sendsRoute"
import { podcastEpisodeHomeOrderRoute } from "./podcast/podcastEpisodeHomeOrder"
import { podcastEpisodeImagesRoute } from "./podcast/podcastEpisodeImagesRoute"
import { podcastEpisodesRoute } from "./podcast/podcastEpisodes"
import { podcastFeedsRoute } from "./podcast/podcastFeeds"
import { topicVideoHomeOrderRoute } from "./podcast/topicVideoHomeOrder"
import { topicVideoImagesRoute } from "./podcast/topicVideoImagesRoute"
import { topicVideosRoute } from "./podcast/topicVideoRoutes"
import { profileOrderRoute } from "./profileOrder"
import { profilePageReadRoute } from "./profilePageRead"
import { profilesRoute } from "./profiles"
import { pushDevicesRoute } from "./pushDevices"
import { apiRateLimiter } from "./rateLimit"
import { flagContentRoute } from "./report/flagContent"
import { scanCalendarRoute } from "./scanCalendar/scanCalendarRoute"
import { searchRoute } from "./search/search"
import { pageHeadRoute } from "./share/pageHead"
import { previewCardsRoute } from "./share/previewCardsRoute"
import { setGateCookie, signGateToken, verifyGateToken, verifyTurnstileToken } from "./signupGate"
import { commentMentionsRoute } from "./social/commentMentionsRoute"
import { commentsRoute } from "./social/commentsRoute"
import { reactionsRoute } from "./social/reactionsRoute"
import { statusReadsRoute } from "./status/statusReadsRoute"
import { teamsRoute } from "./team/teamsRoute"
import { termsAcceptanceRoute } from "./termsAcceptance"
import { TOPIC_ATTACHMENT_UPLOAD_PATH, topicAttachmentsRoute } from "./topic/attachments"
import { findingsRoute } from "./topic/findingsRoute"
import { homeOrderRoute } from "./topic/homeOrder"
import { scansRoute } from "./topic/scans"
import { subscriptionsRoute } from "./topic/subscriptions"
import { topicFeedRoute } from "./topic/topicFeedRoute"
import { topicImagesRoute } from "./topic/topicImagesRoute"
import { topicMemoriesRoute } from "./topic/topicMemoriesRoute"
import { topicsRoute } from "./topic/topicsRoute"
import { updatesRoute } from "./topic/updatesRoute"
import { linkTopicPostsRoute } from "./topicPost/linkTopicPostsRoute"
import { topicPostDiscussionsRoute } from "./topicPost/topicPostDiscussionsRoute"
import { topicPostHomeOrderRoute } from "./topicPost/topicPostHomeOrder"
import { TOPIC_POST_BODY_IMAGE_UPLOAD_PATH, topicPostImagesRoute } from "./topicPost/topicPostImagesRoute"
import { topicPostSummaryRoute } from "./topicPost/topicPostSummaryRoute"
import { TOPIC_POST_PATH, topicPostsRoute } from "./topicPost/topicPostsRoute"
import { topicTransferRoute } from "./topicTransfer/topicTransferRoute"
import { transferPageRoute } from "./topicTransfer/transferPageRoute"
import { toAuthRequest } from "./trustedProxies"
import { unsubscribeRoute } from "./unsubscribeRoute"
import { userBlocksRoute } from "./userBlocks"
import { usernamesRoute } from "./usernames"
import { usersRoute } from "./users"

// better auth's reset-password endpoint, the one unauthenticated route that sends mail to an address it is given
const PASSWORD_RESET_REQUEST_PATH = "/request-password-reset"

// the mcp plugin's authorize endpoint. it shows the consent page only when the request sends prompt=consent
const MCP_AUTHORIZE_PATH = "/oauth2/authorize"

// the base path that every api route comes after
const API_BASE_PATH = "/api"

// the routes that set their own body limit, for chat turns, chat room posts, a spoken question's recording, uploads,
// and the note body save
const OWN_BODY_LIMIT_PATHS = [
	TOPIC_CHAT_PATH,
	TEAM_CHAT_PATH,
	NEW_TOPIC_CHAT_PATH,
	TOPIC_ROOM_PATH,
	TEAM_ROOM_PATH,
	VOICE_TRANSCRIPTION_PATH,
	AVATAR_UPLOAD_PATH,
	TEAM_AVATAR_UPLOAD_PATH,
	TOPIC_ATTACHMENT_UPLOAD_PATH,
	NOTE_BODY_PATH,
	TOPIC_POST_PATH,
	TOPIC_POST_BODY_IMAGE_UPLOAD_PATH,
	PERSONAL_SOURCES_IMPORT_PATH,
].map((routePath) => `${API_BASE_PATH}${routePath}`)

// the api tree, mounted on the server in api/index.ts
export const apiRoute = new Hono<AppEnv>()
	.basePath(API_BASE_PATH)
	// a url with a NUL byte names nothing, and Postgres text rejects one
	.use("*", async (context, next) => {
		if (context.req.url.includes("%00")) {
			return context.json({ error: "invalid url" }, 400)
		}
		await next()
	})
	// resolve the session once per request, so every route that the middleware wraps gets the currentUser
	.use("*", async (context, next) => {
		const session = await auth.api.getSession({ headers: context.req.raw.headers }).catch(toSignedOutSession)
		context.set("user", session?.user ?? null)
		context.set("sessionId", session?.session.id ?? null)
		await next()
	})
	// count every request but the exempt paths against the general limit, by the user else the address
	.use("*", apiRateLimiter)
	// bound every body on the routes with no limit of their own
	.use("*", except(OWN_BODY_LIMIT_PATHS, defaultBodyLimit))
	// an admin response holds other users' data, so neither a browser nor a shared cache keeps a copy
	.use("/admin/*", async (context, next) => {
		await next()
		context.res.headers.set("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
	})
	.on(["POST", "GET"], "/auth/*", async (context) => {
		// redirect a form post to authorize to the same request by get, so it goes through the consent page too
		if (context.req.method === "POST" && context.req.path.endsWith(MCP_AUTHORIZE_PATH)) {
			const authorizeUrl = new URL(context.req.url)
			for (const [name, value] of new URLSearchParams(await context.req.text())) {
				authorizeUrl.searchParams.append(name, value)
			}
			return context.redirect(`${authorizeUrl.pathname}${authorizeUrl.search}`, 303)
		}

		// send every mcp authorize request through the consent page, which the client cannot skip. a request that names
		// no resource asks for the MCP server, so its token is the signed one the server verifies
		if (context.req.method === "GET" && context.req.path.endsWith(MCP_AUTHORIZE_PATH)) {
			const authorizeUrl = new URL(context.req.url)
			authorizeUrl.searchParams.set("prompt", "consent")
			if (!authorizeUrl.searchParams.has("resource")) {
				authorizeUrl.searchParams.set("resource", MCP_RESOURCE_URL)
			}
			return auth.handler(toAuthRequest(context.req.raw, authorizeUrl))
		}

		// the reset-password request sends mail to any address on demand, so it includes the same turnstile gate that signup does
		if (context.req.path.endsWith(PASSWORD_RESET_REQUEST_PATH)) {
			const gateToken = getCookie(context, GATE_COOKIE_NAME) ?? null
			if (!(gateToken && (await verifyGateToken(gateToken)))) {
				return context.json({ error: "missing or expired turnstile check" }, 400)
			}
		}
		return auth.handler(toAuthRequest(context.req.raw))
	})
	// only the password signup form calls this
	.post("/signup-gate", zValidator("json", signupGatePayload), async (context) => {
		const { turnstileToken } = context.req.valid("json")
		if (!(await verifyTurnstileToken(turnstileToken))) {
			return context.json({ error: "turnstile failed" }, 400)
		}
		// mark turnstile checked with a short-lived cookie. create.before reads it once signup actually completes
		setGateCookie(context, await signGateToken())
		return context.json({ ok: true })
	})
	// the app's gate beside it, which sets the same cookie from device attestation
	.route("/", appSignupGateRoute)
	.route("/", personalSourcesRoute)
	.route("/", personalSourcesImportsRoute)
	.route("/", aiAgentAccountsRoute)
	.route("/", personalSourcesSendsRoute)
	.route("/", personalSourcesEmailSetupRoute)
	.route("/", personalSourcesInboundRoute)
	// the unsubscribe link of a topic scan email or a notifications email, and its one-click post
	.route("/", unsubscribeRoute)
	// public: the home's and the topics page's sections. a signed-out visitor gets home and popular, just no "yours"
	.route("/", topicFeedRoute)
	// the site search, then the topic routes, with the calendar's schedule writes
	.route("/", searchRoute)
	.route("/", topicsRoute)
	.route("/", scanCalendarRoute)
	.route("/", topicMemoriesRoute)
	.route("/", topicImagesRoute)
	.route("/", podcastEpisodeImagesRoute)
	.route("/", badgesRoute)
	// the home catalog and its ordering share the API origin
	.route("/", homeRoute)
	.route("/", podcastEpisodeHomeOrderRoute)
	.route("/", topicVideoHomeOrderRoute)
	.route("/", topicPostHomeOrderRoute)
	// a topic's, a podcast episode's, and a Topic Post's place among the featured items of their person's profile
	.route("/", profileOrderRoute)
	// a topic page's view, and the counts the topic and podcast episode pages read
	.route("/", countsRoute)
	// the film, discussion, and Scan status reads that a page's poll sends in place of its page
	.route("/", statusReadsRoute)
	// the Dashboard pages' snapshots and share images
	.route("/", dashboardsRoute)
	.route("/", platformDashboardRoute)
	// the flag content route
	.route("/", flagContentRoute)
	// the topic finding routes
	.route("/", findingsRoute)
	// the manual scan route
	.route("/", scansRoute)
	// the manual start of an Inspection, its Inspection Repository, its Inspection Findings, and their Fix Prompts
	.route("/", githubAppRoute)
	.route("/", inspectionConnectionRoute)
	.route("/", inspectionsRoute)
	.route("/", inspectionRepositoryRoute)
	.route("/", inspectionFindingsRoute)
	.route("/", inspectionReportCardRoute)
	.route("/", fixPromptRoute)
	// the updates list and the day's recap
	.route("/", updatesRoute)
	// the news: the user's own, and a profile's
	.route("/", newsRoute)
	.route("/", recentUpdatesVideoRoute)
	// the podcast episode routes, then the podcast feed and cover routes
	.route("/", podcastEpisodesRoute)
	.route("/", topicVideosRoute)
	.route("/", topicVideoImagesRoute)
	.route("/", podcastFeedsRoute)
	// the chat routes
	.route("/", privateChatRoute)
	// the chat room list, its mention count, and the team chat routes
	.route("/", chatRoomRoute)
	// the voice routes: a spoken question's transcription, a reply's speech, and the spoken events
	.route("/", voiceRoute)
	// the note routes and their comment threads
	.route("/", notesRoute)
	.route("/", noteCommentsRoute)
	// reactions, comment threads, and the mention suggestions
	.route("/", reactionsRoute)
	.route("/", commentsRoute)
	// a user's unseen comment mentions, and the mark that they saw them
	.route("/", commentMentionsRoute)
	// a topic's posts: their drafts, their publish, and their pages
	.route("/", topicPostsRoute)
	.route("/", linkTopicPostsRoute)
	.route("/", topicPostImagesRoute)
	.route("/", topicPostDiscussionsRoute)
	.route("/", topicPostSummaryRoute)
	// the kept chat attachment routes
	.route("/", chatAttachmentsRoute)
	// the subscription routes
	.route("/", subscriptionsRoute)
	// creating, revoking, and accepting invite links
	.route("/", invitesRoute)
	// the user-invite routes, and the routes that answer an invitation received
	.route("/", userInvitesRoute)
	.route("/", receivedInvitesRoute)
	// the routes that offer an Inspection to another account, and the page that takes it over
	.route("/", topicTransferRoute)
	.route("/", transferPageRoute)
	// the team routes
	.route("/", teamsRoute)
	// the activity page route
	.route("/", activityRoute)
	// the topic attachment routes
	.route("/", topicAttachmentsRoute)
	// the billing routes and the web billing webhook
	.route("/", billingRoute)
	// the avatar routes
	.route("/", avatarsRoute)
	// the page head routes
	.route("/", pageHeadRoute)
	// the link-preview cards for topic, profile, team, and invite links
	.route("/", previewCardsRoute)
	// the public profile routes, and the profile's page read
	.route("/", profilesRoute)
	.route("/", profilePageReadRoute)
	// the username update route
	.route("/", usernamesRoute)
	// closing an account, by an admin or by its own user
	.route("/", usersRoute)
	// user blocks: blocking a user, unblocking them, and the list
	.route("/", userBlocksRoute)
	// registering a phone for push notifications, unregistering it, and the push preferences
	.route("/", pushDevicesRoute)
	// accepting the published Terms
	.route("/", termsAcceptanceRoute)
	// the mcp client name route
	.route("/", mcpClientsRoute)
	// the admin console routes
	.route("/", adminRoute)
	.route("/", adminBlocksRoute)
	.route("/", homeOrderRoute)

// a session read that Better Auth rejects as unauthorized reads as signed out. the session's Postgres row is gone.
// any other failure still fails the request
function toSignedOutSession(error: unknown): null {
	if (isAPIError(error) && error.statusCode === 401) {
		return null
	}
	throw error
}
