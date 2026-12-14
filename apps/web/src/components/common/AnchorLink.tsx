import { isCodexConversationUrl } from "@carlnotes/contracts/personalSourcesUrls"
import { toCtaTag } from "@carlnotes/contracts/signupCta"
import { SITE_URL } from "@carlnotes/contracts/site"
import { defaultParseSearch, Link } from "@tanstack/react-router"
import type * as React from "react"
import { createContext, useContext } from "react"
import { isPathAtOrAfter } from "@/lib/utils"
import { captureVisitEvent } from "@/lib/visitAnalytics"

// the uri schemes that open another app in the same tab with no target or rel, like a mail client or a podcast app
const URI_SCHEME_PREFIXES = ["mailto:", "tel:", "sms:", "cursor:", "vscode:", "podcast:", "pcast:"]

// the paths the server answers itself, which the client router has no routes for: the docs site, the blog, the
// releases, the Nightshift component browser, and the api's own files, which download, or open in a new tab with
// isNewTab
const SERVER_PATH_PREFIXES = ["/docs", "/blog", "/releases", "/nightshift", "/api"]

// the target and rel of a link that opens in a new tab. noopener denies the opened page a way back to this one
const NEW_TAB_PROPS = { target: "_blank", rel: "noopener noreferrer" }

/**
 * Provides the connected site URL when an embedded host blocks document base URLs.
 */
export const LinkBaseUrlContext = createContext<string | null>(null)

/**
 * Opens a link through an embedded host.
 */
export const LinkOpenerContext = createContext<((url: string) => void) | null>(null)

/**
 * Names the ref that every link opened through the link opener adds to a url on the site's own origin.
 */
export const LinkRefContext = createContext<string | null>(null)

/**
 * The component that every link in feature code goes through
 * the href decides how it renders
 */
export function AnchorLink({
	href,
	isUserContent,
	isNewTab,
	replace,
	resetScroll,
	children,
	...props
}: React.ComponentProps<"a"> & {
	href: string
	isUserContent?: boolean
	// opens a server path or an internal route in a new tab. an external link always opens in one
	isNewTab?: boolean
	replace?: boolean
	resetScroll?: boolean
}) {
	// a link under a link opener opens its absolute url through it, such as in the host around an MCP view, whose
	// document's base url is the site that served it. web urls and existing Codex chat references use the host
	const openLink = useContext(LinkOpenerContext)
	const linkBaseUrl = useContext(LinkBaseUrlContext)
	const linkRef = useContext(LinkRefContext)
	if (openLink) {
		const baseUrl = linkBaseUrl ?? globalThis.document?.baseURI ?? SITE_URL
		const absoluteUrl = toAbsoluteLinkUrl({ href, baseUrl, linkRef })
		if (
			!absoluteUrl.startsWith("https://") &&
			!absoluteUrl.startsWith("http://") &&
			!isCodexConversationUrl(absoluteUrl)
		) {
			return <a {...props}>{children}</a>
		}
		const handleOpenerClick = (event: React.MouseEvent<HTMLAnchorElement>): void => {
			props.onClick?.(event)
			event.preventDefault()
			openLink(absoluteUrl)
		}
		// the new tab's target opens the link before the page hydrates too, so a click in a frame never loads the page in
		// the frame
		return (
			<a href={absoluteUrl} {...NEW_TAB_PROPS} {...props} onClick={handleOpenerClick}>
				{children}
			</a>
		)
	}

	// a uri scheme link opens another app, so it gets no target and no rel
	if (URI_SCHEME_PREFIXES.some((prefix) => href.startsWith(prefix)) || isCodexConversationUrl(href)) {
		return (
			<a href={href} {...props}>
				{children}
			</a>
		)
	}

	// a server path does not use the router, so the link is a plain anchor with a full page load, in a new tab with
	// isNewTab
	const path = href.split(/[?#]/, 1)[0] ?? href
	const newTabProps = isNewTab ? NEW_TAB_PROPS : {}
	if (SERVER_PATH_PREFIXES.some((prefix) => isPathAtOrAfter(path, prefix))) {
		return (
			<a href={href} {...newTabProps} {...props}>
				{children}
			</a>
		)
	}

	// an internal route navigates client-side. the router takes the path, the query, and the hash as separate props.
	// the site url lets the relative href parse, and the query parses as it does on a full page load.
	// a protocol-relative url, two slashes then a host, is another site and not a route
	if (href.startsWith("/") && !href.startsWith("//")) {
		const url = new URL(href, SITE_URL)

		// a link with a cta param reports its cta tag as a visit event
		const ctaTag = toCtaTag(url.searchParams.get("cta"))
		const handleClick = (event: React.MouseEvent<HTMLAnchorElement>): void => {
			props.onClick?.(event)
			if (ctaTag) {
				captureVisitEvent("visit_cta_clicked", { cta: ctaTag })
			}
		}
		return (
			<Link
				to={url.pathname}
				search={defaultParseSearch(url.search)}
				hash={url.hash.slice(1)}
				replace={replace}
				resetScroll={resetScroll}
				{...newTabProps}
				{...props}
				onClick={handleClick}
			>
				{children}
			</Link>
		)
	}

	// everything else is external. noopener denies the opened page a way back to this one.
	// a user content link gets rel ugc (use generated content - not vouched for) for search engines and keeps its referrer.
	// only a web url gets an href. a javascript or data scheme renders its text with nothing to follow
	const isWebUrl = href.startsWith("https://") || href.startsWith("http://") || href.startsWith("//")
	return (
		<a
			href={isWebUrl ? href : undefined}
			target="_blank"
			rel={isUserContent ? "noopener ugc" : "noopener noreferrer"}
			{...props}
		>
			{children}
		</a>
	)
}

// the link, the base url it resolves against, and the ref to add if it stays on the base url's origin
type ToAbsoluteLinkUrlOptions = { href: string; baseUrl: string; linkRef: string | null }

// resolve a link to its absolute url, with the ref in its query if it stays on the base url's origin
function toAbsoluteLinkUrl({ href, baseUrl, linkRef }: ToAbsoluteLinkUrlOptions): string {
	const linkUrl = new URL(href, baseUrl)
	if (linkRef && linkUrl.origin === new URL(baseUrl).origin) {
		linkUrl.searchParams.set("ref", linkRef)
	}
	return linkUrl.toString()
}
