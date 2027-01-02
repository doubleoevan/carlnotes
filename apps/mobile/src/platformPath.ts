import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { isSiteUrl, SITE_URL } from "@carlnotes/contracts/site"
import { isOfferToken } from "@carlnotes/contracts/topicTransfers"

/**
 * Maps implemented CarlNotes pages to platform routes, including bylines and canonical Topic slugs.
 */
export function toPlatformPath(href: string): string {
	const isRelative = href.startsWith("/") && !href.startsWith("//")
	if (!isRelative && !isSiteUrl(href)) {
		return href
	}
	const url = new URL(href, SITE_URL)
	// direct note links keep the owning page context in the app editor
	if (/^\/(topics|teams)\/[^/]+\/(?:notes\/[^/]+|chat)\/?$/.test(url.pathname)) {
		return `${url.pathname}${url.search}${url.hash}`
	}
	// match canonical and app episode paths before the generic Topic route
	const episode = url.pathname.match(/^\/topics\/([^/]+)(?:\/[^/]+)?\/episodes\/(\d+)\/(\d+)\/?$/)
	if (episode) {
		return `/topics/${episode[1]}/episodes/${episode[2]}/${episode[3]}${url.search}${url.hash}`
	}

	// a Topic Post's canonical and app paths, before the generic Topic route
	const topicPost = url.pathname.match(/^\/topics\/([^/]+)(?:\/[^/]+)?\/posts\/([^/]+)(?:\/[^/]+)?\/?$/)
	if (topicPost) {
		return `/topics/${topicPost[1]}/posts/${topicPost[2]}${url.search}${url.hash}`
	}

	// a Topic with or without its slug
	const topic = url.pathname.match(/^\/topics\/([^/]+)(?:\/(?!notes(?:\/|$))[^/]+)?\/?$/)
	if (topic) {
		return `/topics/${topic[1]}${url.search}${url.hash}`
	}

	// the pages whose web path is their native path
	const pathname = url.pathname.replace(/\/+$/, "")
	if (toPlatformDashboardWindow(pathname)) {
		return pathname + url.search + url.hash
	}
	// the page of a Transfer Offer is after /invite too, and only the web has the page
	if (isTransferOfferPath(pathname)) {
		return `${SITE_URL}${pathname}${url.search}${url.hash}`
	}
	// strip the site origin while preserving the path, query and fragment
	if (pathname === "/topics" || /^\/(?:account|plans|activity|calendar|teams|profiles)(?:\/|$)/.test(url.pathname)) {
		return `${url.pathname}${url.search}${url.hash}`
	}
	return href
}

// the native routes under app/, as path patterns, with the tab and session screens
const NATIVE_ROUTE_PATTERNS = [
	/^\/$/,
	/^\/(search|settings|account|activity|calendar|chat|plans|sign-in|sign-up|teams|topics)$/,
	/^\/invite\/[^/]+$/,
	/^\/profiles\/[^/]+(\/specials\/(topics|podcasts))?$/,
	/^\/teams\/[^/]+(\/chat|\/specials|\/notes\/[^/]+)?$/,
	/^\/topics\/[^/]+(\/chat|\/notes\/[^/]+|\/episodes\/\d+\/\d+|\/posts\/[^/]+)?$/,
]

/**
 * Returns true if a path, with or without its query and hash, has a native route.
 */
export function hasNativeRoute(path: string): boolean {
	const pathname = (path.split(/[?#]/, 1)[0] ?? path).replace(/\/+$/, "") || "/"
	if (isTransferOfferPath(pathname)) {
		return false
	}
	return !!toPlatformDashboardWindow(pathname) || NATIVE_ROUTE_PATTERNS.some((pattern) => pattern.test(pathname))
}

// whether a path opens the page of a Transfer Offer
function isTransferOfferPath(pathname: string): boolean {
	const inviteToken = pathname.match(/^\/invite\/([^/]+)$/)?.[1]
	return inviteToken !== undefined && isOfferToken(inviteToken)
}
