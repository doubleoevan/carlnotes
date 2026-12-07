import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { PlatformDashboardCharts } from "@carlnotes/core/components/PlatformDashboardCharts"
import { isInspectionTopicSlug } from "@carlnotes/core/lib/inspectionTopicPage"
import { createFileRoute, useLocation } from "@tanstack/react-router"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { PlatformDashboardLayout, platformDashboardElements } from "@/components/dashboard/PlatformDashboardLayout"
import { HomeSkeleton } from "@/components/layout/HomeSkeleton"
import { Layout } from "@/components/layout/Layout"
import { TopicFeedSkeleton } from "@/components/topic/TopicFeedSkeleton"
import { TopicSkeleton } from "@/components/topic/TopicSkeleton"
import { hasSessionCookie } from "@/lib/sessionCookie"
import { PAGE_CLASS } from "@/lib/styleClasses"
import { NotFoundPage } from "@/pages/NotFoundPage"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"

// every page but the auth pages and the join page shares one topic feed context and the Layout shell: header,
// search bar, footer. a path that only partly matches a page renders NotFoundPage inside the shell
export const Route = createFileRoute("/_layout")({
	// render on the server only for a request with no session cookie. the server reads the api without the
	// cookie, so a server render always shows a visitor's page
	ssr: async () => !(await hasSessionCookie()),
	pendingComponent: LayoutPending,
	pendingMs: 0,
	pendingMinMs: 0,
	component: LayoutRoute,
	notFoundComponent: NotFoundPage,
})

function LayoutRoute() {
	return (
		<TopicFeedProvider>
			<Layout />
		</TopicFeedProvider>
	)
}

// the last segment of a Topic page's path is its slug
const TOPIC_PAGE_PATH_PATTERN = /^\/topics\/[^/]+\/([^/]+)\/?$/

// Only the public shell can appear in the HTML for a request with a session cookie.
function LayoutPending() {
	// A signed-in Specials visit starts with the same public header and chart cards as its pending page read.
	const pathname = useLocation({ select: (location) => location.pathname })
	const window = toPlatformDashboardWindow(pathname)
	if (window) {
		return (
			<div role="status" aria-busy="true" aria-label="Loading Specials" className="hidden scripted:block">
				<div inert>
					<PlatformDashboardLayout window={window} isPending>
						<PlatformDashboardCharts
							window={window}
							elements={platformDashboardElements}
							seriesColors={[]}
							onItemPress={() => {}}
						/>
					</PlatformDashboardLayout>
				</div>
			</div>
		)
	}

	// match the first frame to the page that takes over after hydration
	if (pathname === "/" || pathname === "/topics" || pathname === "/topics/") {
		return (
			<main aria-label="Loading page" aria-busy="true" className={PAGE_CLASS}>
				{pathname === "/" ? <HomeSkeleton includeNews /> : <TopicFeedSkeleton />}
			</main>
		)
	}

	// a Topic page starts as the page itself does while it loads: steeping for an inspection Topic, else its skeleton.
	// every other page steeps
	const topicSlug = TOPIC_PAGE_PATH_PATTERN.exec(pathname)?.[1]
	return (
		<main aria-label="Loading page" aria-busy="true" className={PAGE_CLASS}>
			{topicSlug && !isInspectionTopicSlug(topicSlug) ? (
				<TopicSkeleton />
			) : (
				<CoffeeLoading className="min-h-64 text-base" />
			)}
		</main>
	)
}
