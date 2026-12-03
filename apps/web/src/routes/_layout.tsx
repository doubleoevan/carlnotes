import { toPlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { PlatformDashboardCharts } from "@carlnotes/core/components/PlatformDashboardCharts"
import { createFileRoute, useLocation } from "@tanstack/react-router"
import { PlatformDashboardLayout, platformDashboardElements } from "@/components/dashboard/PlatformDashboardLayout"
import { Layout } from "@/components/layout/Layout"
import { TopicFeedSkeleton } from "@/components/topic/TopicFeedSkeleton"
import { hasSessionCookie } from "@/lib/sessionCookie"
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

// Only the public shell can appear in the HTML for a request with a session cookie.
function LayoutPending() {
	// A signed-in Specials visit starts with the same public header and chart cards as its pending page read.
	const window = useLocation({ select: (location) => toPlatformDashboardWindow(location.pathname) })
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
	return (
		<main aria-label="Loading page" aria-busy="true" className="mx-auto max-w-7xl px-4">
			<TopicFeedSkeleton />
		</main>
	)
}
