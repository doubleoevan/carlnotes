import { fetchPlatformDashboardPage } from "@carlnotes/client/pageReadClient"
import { toHeadTags } from "@carlnotes/core/lib/pageHead"
import { createFileRoute } from "@tanstack/react-router"
import { loadPageReadOnServer } from "@/lib/loadOnServer"
import { PlatformDashboardPage } from "@/pages/PlatformDashboardPage"

export const Route = createFileRoute("/_layout/specials")({
	validateSearch: (search: Record<string, unknown>) => ({
		createTopic: search.createTopic === 1 || search.createTopic === "1" ? 1 : undefined,
	}),
	loader: () => loadPageReadOnServer(() => fetchPlatformDashboardPage("week")),
	head: ({ loaderData }) => toHeadTags(loaderData?.head),
	component: PlatformDashboardRoute,
})

function PlatformDashboardRoute() {
	const page = Route.useLoaderData()
	const { createTopic } = Route.useSearch()
	return <PlatformDashboardPage key="week" window="week" initialPage={page} createTopic={createTopic === 1} />
}
