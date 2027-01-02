import { authClient } from "@carlnotes/client/authClient"
import { SITE_TITLE } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { isEmbedPath } from "@carlnotes/contracts/topicWidgets"
import { TopicVideoDialogProvider } from "@carlnotes/core/components/TopicVideoDialogProvider"
import { useTopicUpdatesWriteInvalidation } from "@carlnotes/core/hooks/useTopicUpdates"
import { DARK_CLASS_SCRIPT } from "@carlnotes/nightshift/theme"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createRootRoute, HeadContent, Outlet, Scripts, useLocation } from "@tanstack/react-router"
import { type ReactNode, useEffect, useState } from "react"
import { UncopiedTextDialog } from "@/components/common/UncopiedTextDialog"
import { Toaster } from "@/components/primitives/sonner"
import { HERO_DARK, HERO_LIGHT, THEME_COLOR_META_NAME } from "@/hooks/useTheme"
import { toAppStoreBannerMeta } from "@/lib/appStoreBanner"
import { hasSessionCookie } from "@/lib/sessionCookie"
import { captureVisit, startVisitAnalytics } from "@/lib/visitAnalytics"
import { saveUncopiedText } from "@/stores/uncopiedTextStore"
import "@/globals.css"

// the site-wide description, the default for a page with no head of its own
const SITE_DESCRIPTION = "Carl keeps up with your topics and turns what matters into notes worth reading."

// the site-wide share card image, the default for a page with no head of its own
const SITE_IMAGE_URL = `${SITE_URL}/opengraph-image.png`

// the script that adds the scripted class and sets the theme class before first paint.
// the theme-color meta tag follows the theme's hero color
const FIRST_PAINT_SCRIPT = `(() => {
  document.documentElement.classList.add("scripted")
  ${DARK_CLASS_SCRIPT}
  if (document.documentElement.classList.contains("dark")) {
    document.querySelector('meta[name="${THEME_COLOR_META_NAME}"]')?.setAttribute("content", "${HERO_DARK}")
  }
})()`

// the document every route renders inside, with the head defaults a route's own head replaces
export const Route = createRootRoute({
	head: ({ matches }) => ({
		meta: [
			{ charSet: "utf-8" },
			// the App Store banner, on every page once the record exists, with the deepest match as the page's path
			...toAppStoreBannerMeta(matches.at(-1)?.pathname ?? "/"),
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content",
			},
			{ name: THEME_COLOR_META_NAME, content: HERO_LIGHT },
			{ title: SITE_TITLE },
			{ name: "description", content: SITE_DESCRIPTION },
			{ property: "og:type", content: "website" },
			{ property: "og:site_name", content: "CarlNotes" },
			{ property: "og:url", content: SITE_URL },
			{ property: "og:title", content: SITE_TITLE },
			{ property: "og:description", content: SITE_DESCRIPTION },
			{ property: "og:image", content: SITE_IMAGE_URL },
			{ property: "og:image:width", content: "1200" },
			{ property: "og:image:height", content: "630" },
			{ property: "og:image:alt", content: SITE_TITLE },
			{ name: "twitter:card", content: "summary_large_image" },
			{ name: "twitter:site", content: "@notesofcarl" },
			{ name: "twitter:title", content: SITE_TITLE },
			{ name: "twitter:description", content: SITE_DESCRIPTION },
			{ name: "twitter:image", content: SITE_IMAGE_URL },
		],
		scripts: [{ children: FIRST_PAINT_SCRIPT }],
		links: [
			{ rel: "icon", href: "/favicon.ico", sizes: "any" },
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
			{ rel: "icon", href: "/favicon-96x96.png", type: "image/png", sizes: "96x96" },
			{ rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
			{ rel: "manifest", href: "/site.webmanifest" },
			{ rel: "alternate", type: "application/rss+xml", title: "CarlNotes", href: "/feed.xml" },
		],
	}),
	// whether the page request brought a session cookie, read once on the server. hasSessionCookie is always false
	// in the browser, so shouldReload keeps a navigation from rerunning the loader
	loader: () => hasSessionCookie(),
	shouldReload: false,
	shellComponent: RootShell,
	component: RootComponent,
})

// the html document, which the server renders even for a route with ssr off. the theme script adds the dark
// class before React hydrates, and suppressHydrationWarning silences the class mismatch
function RootShell({ children }: { children: ReactNode }) {
	return (
		<html lang="en" suppressHydrationWarning>
			<head>
				<HeadContent />
			</head>
			<body>
				{children}
				<Scripts />
			</body>
		</html>
	)
}

// the routed page, which reads the session on every path but a widget's. a widget renders as a visitor in a frame on
// another site, so it never asks for a session
function RootComponent() {
	// select the one fact the root needs, so a navigation inside the app does not render the root again
	const isTopicWidgetPage = useLocation({ select: (location) => isEmbedPath(location.pathname) })
	return isTopicWidgetPage ? <RootPage userId={null} /> : <SessionRootPage />
}

// the routed page with the signed-in user's id, or none for a visitor
function SessionRootPage() {
	const { data: session } = authClient().useSession()
	return <RootPage userId={session?.user.id ?? null} />
}

// the routed page inside the query client every page shares, beside the visit analytics and the toast host
function RootPage({ userId }: { userId: string | null }) {
	// create one query client for each server request and each page load in the browser, with no focus re-fetch and no
	// automatic retry
	const [queryClient] = useState(
		() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } }),
	)
	// the user's own writes read their news again
	useTopicUpdatesWriteInvalidation(queryClient)
	return (
		<QueryClientProvider client={queryClient}>
			<VisitAnalytics />
			<TopicVideoDialogProvider viewerId={userId}>
				<Outlet />
			</TopicVideoDialogProvider>
			{/* the toast host for every route, and the dialog for a copy that the browser refused */}
			<Toaster />
			<UncopiedTextDialog />
			<UncopiedTextReset />
		</QueryClientProvider>
	)
}

// close the dialog of a refused copy once another page opens
function UncopiedTextReset(): null {
	const { pathname } = useLocation()
	// biome-ignore lint/correctness/useExhaustiveDependencies: the path is the signal to close, not a value read here
	useEffect(() => saveUncopiedText(null), [pathname])
	return null
}

// report each page opened. the app navigates without a page reload, so a route change counts as a view
function VisitAnalytics(): null {
	const { pathname } = useLocation()
	// biome-ignore lint/correctness/useExhaustiveDependencies: the path is the signal to report, not a value read here
	useEffect(() => {
		void startVisitAnalytics()
		captureVisit()
	}, [pathname])
	return null
}
