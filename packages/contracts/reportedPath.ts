// the path a page is reported as, with its ids and its slug replaced by their route's shapes

// the routes whose second segment is an id, and the shape each one reports as
const ROUTE_ID_SHAPES = new Map([
	["topics", ":id"],
	["profiles", ":userId"],
	["teams", ":teamId"],
	["invite", ":token"],
	["podcast-feeds", ":token"],
	["blog", ":slug"],
	["releases", ":tag"],
	["posts", ":postId"],
	["episodes", ":episodeId"],
])

// the routes whose segment after the id is the page's name as a slug, and the shape it reports as
const ROUTE_SLUG_SHAPES = new Map([["topics", ":slug"]])

// public Starlight pages, checked against the published docs tree
const documentationPaths = new Set([
	"/docs/account/add-to-ai",
	"/docs/account/carls-calendar",
	"/docs/account/notifications",
	"/docs/account/plans-and-limits",
	"/docs/account/reporting-and-blocking",
	"/docs/account/specials",
	"/docs/feed/chat",
	"/docs/feed/coffee-break",
	"/docs/feed/editing-a-topic-in-chat",
	"/docs/feed/hot-takes",
	"/docs/feed/making-a-topic-in-chat",
	"/docs/feed/open-mic",
	"/docs/feed/reading-your-feed",
	"/docs/feed/searching",
	"/docs/feed/tasting-notes",
	"/docs/get-the-app",
	"/docs/inspections/costs-models-and-schedule",
	"/docs/inspections/issues-and-fix-prompts",
	"/docs/inspections/languages",
	"/docs/inspections/private-repositories",
	"/docs/inspections/report-card-and-readme-badge",
	"/docs/inspections/take-over-an-inspection",
	"/docs/inspections/what-carl-checks",
	"/docs/quickstart",
	"/docs/teams/group-chat",
	"/docs/teams/teaming-up",
	"/docs/topics/adding-sources",
	"/docs/topics/attachments",
	"/docs/topics/brew-diary",
	"/docs/topics/email-carl",
	"/docs/topics/health-code-inspections",
	"/docs/topics/personal-sources",
	"/docs/topics/security-faq",
	"/docs/topics/send-ai-chats-to-carlnotes",
	"/docs/topics/skills",
	"/docs/topics/topic-and-podcast-visions",
	"/docs/topics/topic-widget",
	"/docs/topics/writing-a-prompt",
])
// the api paths whose segment after them is a private token, and the shape each one reports as
const API_TOKEN_PATH_SHAPES = [["/api/calendar-feeds/", "/api/calendar-feeds/:tokenFile"]] as const

/**
 * Returns the path as a report names it, with an id segment, a topic's slug and an api route's private token replaced
 * by their route's shapes.
 */
export function toReportedPath(pathname: string): string {
	// strip search text, sign-in codes, and fragments before shaping any route
	const requestPath = (pathname.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "") || "/"

	// an api path's private token reports as its route's shape, whatever follows it
	const apiTokenPathShape = API_TOKEN_PATH_SHAPES.find(([tokenPath]) => requestPath.startsWith(tokenPath))
	if (apiTokenPathShape) {
		return apiTokenPathShape[1]
	}

	// preserve known API collections without retaining dynamic IDs
	if (requestPath.startsWith("/api/")) {
		return apiRoute(requestPath)
	}
	// a topic widget's path reports as the topic's route after its embed prefix
	if (requestPath.startsWith("/embed/")) {
		return `/embed${toReportedPath(requestPath.slice("/embed".length))}`
	}
	// keep published guides identifiable without retaining unknown subpaths
	if (requestPath.startsWith("/docs/")) {
		return requestPath === "/docs/index" ? "/docs" : documentationPaths.has(requestPath) ? requestPath : "/unknown"
	}

	// distinguish the shared Specials page from a Team with an identifier
	if (requestPath === "/teams/specials") {
		return requestPath
	}

	return pagePath(requestPath)
}

function pagePath(requestPath: string): string {
	// use the static page allowlist when the route has no identifier
	const [, routeSegment, idSegment, ...restSegments] = requestPath.split("/")
	const routeIdShape = ROUTE_ID_SHAPES.get(routeSegment ?? "")
	if (!routeSegment || !routeIdShape || !idSegment) {
		return staticPage(requestPath)
	}
	// shape both native and web note routes, including a web topic's optional slug
	const noteIndex = restSegments.indexOf("notes")
	if ((routeSegment === "topics" || routeSegment === "teams") && noteIndex >= 0) {
		return [
			"",
			routeSegment,
			routeIdShape,
			...(noteIndex > 0 ? [":slug"] : []),
			"notes",
			...(restSegments[noteIndex + 1] ? [":noteId"] : []),
		].join("/")
	}
	// replace the slug after a topic's id with the slug shape. the slug is the topic's name
	const [slugSegment, ...laterSegments] = restSegments
	const slugShape = ROUTE_SLUG_SHAPES.get(routeSegment)
	const nestedRouteSegments = nestedSegments(slugShape, slugSegment, laterSegments, restSegments)
	const reportedSegments = withSlug(nestedRouteSegments, laterSegments, slugSegment, slugShape)
	addNestedRoute(nestedRouteSegments, reportedSegments)
	return ["", routeSegment, routeIdShape, ...reportedSegments].join("/")
}

function addNestedRoute(nestedRouteSegments: string[], reportedSegments: string[]): void {
	// replace episode numbers with route parameters
	if (nestedRouteSegments[0] === "episodes") {
		reportedSegments.push("episodes", ":season", ":episodeNumber")
	}

	// preserve the presence of a post slug without its value
	if (nestedRouteSegments[0] === "posts") {
		reportedSegments.push("posts", ":postId")
		if (nestedRouteSegments.length > 2) {
			reportedSegments.push(":postSlug")
		}
	}

	// restrict Specials to the two known sections
	if (nestedRouteSegments[0] === "specials") {
		reportedSegments.push("specials")
		if (nestedRouteSegments[1] === "podcasts" || nestedRouteSegments[1] === "topics") {
			reportedSegments.push(nestedRouteSegments[1])
		}
	}

	// keep the fixed chat and settings paths
	if (nestedRouteSegments[0] === "chat") {
		reportedSegments.push("chat")
	}
	if (nestedRouteSegments[0] === "settings") {
		reportedSegments.push("settings")
	}
}

function staticPage(requestPath: string): string {
	return /^\/(?:account|activity|admin|blog|calendar|chat|open-web|settings|sign-up|docs|episodes|invite|login|mcp|plans|privacy|profiles|releases|reset-password|search|sign-in|signup|specials|teams|terms|topics|trust|unsubscribe)?$/.test(
		requestPath,
	) || ["/mcp/consent", "/specials/day"].includes(requestPath)
		? requestPath
		: "/unknown"
}

const apiRouteSegments = new Set([
	"accept",
	"accounts",
	"admin",
	"app",
	"app-challenge",
	"attachments",
	"audio.mp3",
	"auth",
	"avatar",
	"avatars",
	"billing",
	"block",
	"body",
	"body-images",
	"budget",
	"by-id",
	"captions.vtt",
	"chapters",
	"chapters.json",
	"chat",
	"chat-attachments",
	"check",
	"checkout",
	"comments",
	"connect",
	"console",
	"context",
	"dashboard",
	"decline",
	"decode-failures",
	"devices",
	"discussion",
	"download",
	"email",
	"episodes",
	"estimate",
	"estimates",
	"events",
	"feed",
	"feedback",
	"fix-prompt",
	"fix-prompt-model-recommendations",
	"flag-content",
	"github",
	"github-app",
	"home",
	"home-order",
	"image",
	"imports",
	"inbound",
	"inspection-calls",
	"inspection-findings",
	"inspection-journal",
	"inspection-models",
	"inspection-provider",
	"inspection-report-card",
	"inspection-topics",
	"inspections",
	"invite",
	"invite-access",
	"invites",
	"join-requests",
	"journal",
	"link-preview",
	"me",
	"media",
	"member-visibility",
	"members",
	"mentions-seen",
	"messages",
	"mobile-minimum-versions",
	"module-paths",
	"modules",
	"new-topic",
	"news",
	"notes",
	"notifications",
	"opener",
	"page",
	"personal-sources",
	"plan",
	"played",
	"podcast-episodes",
	"podcast-feed",
	"podcast-feeds",
	"portal",
	"posts",
	"preview",
	"profiles",
	"public-topic-speech",
	"push-devices",
	"rating",
	"read",
	"recap",
	"recent-updates-video",
	"regenerate",
	"releases",
	"reports",
	"repositories",
	"repository",
	"resend",
	"resolve",
	"revenuecat",
	"role",
	"room",
	"rooms",
	"scan-calendar",
	"scans",
	"schedule",
	"schedule-changes",
	"search",
	"signup-gate",
	"skill",
	"specials",
	"speech",
	"spend-control-settings",
	"stop",
	"store",
	"stripe",
	"summary",
	"sync",
	"teams",
	"topic-findings",
	"topic-posts",
	"topic-transfers",
	"topic-updates",
	"topicPosts",
	"topics",
	"transcript.html",
	"transcription",
	"transfer",
	"updates",
	"usernames",
	"users",
	"video",
	"video.mp4",
	"view",
	"webhooks",
])

function apiRoute(requestPath: string): string {
	// retain fixed collection names and replace identifiers
	const apiPathSegments = requestPath.split("/").slice(2)
	return ["/api", ...apiPathSegments.map((apiSegment) => (apiRouteSegments.has(apiSegment) ? apiSegment : ":id"))].join(
		"/",
	)
}

function withSlug(
	nestedRouteSegments: string[],
	followingSegments: string[],
	routeSlug: string | undefined,
	routeSlugShape: string | undefined,
): string[] {
	return nestedRouteSegments === followingSegments && routeSlug && routeSlugShape ? [routeSlugShape] : []
}

function nestedSegments(
	routeSlugShape: string | undefined,
	routeSlug: string | undefined,
	followingSegments: string[],
	remainingSegments: string[],
): string[] {
	return routeSlugShape && !["episodes", "posts", "chat"].includes(routeSlug ?? "")
		? followingSegments
		: remainingSegments
}
