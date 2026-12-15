import { searchSite } from "@carlnotes/client/searchClient"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { createRootRoute, createRoute } from "@tanstack/react-router"
import { expect, mocked, within } from "storybook/test"
import { toValidatedRouteSearch } from "@/components/search/searchRouteSearch"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { SEARCH_PAGE_FIXTURE } from "../../.storybook/fixtures/search"
import { mockTopicFeed } from "../../.storybook/fixtures/topicFeed"
import { SearchPage } from "./SearchPage"

// Search reads its loader and validated URL through the nested /_layout/search route ID.
const rootRoute = createRootRoute()
const layoutRoute = createRoute({ getParentRoute: () => rootRoute, id: "_layout" })
const searchRoute = createRoute({
	getParentRoute: () => layoutRoute,
	path: "search",
	validateSearch: toValidatedRouteSearch,
})
rootRoute.addChildren([layoutRoute.addChildren([searchRoute])])

const meta = {
	title: "Pages/SearchPage",
	component: SearchPage,
	render: () => (
		<TopicFeedProvider>
			<SearchPage />
		</TopicFeedProvider>
	),
	beforeEach: [
		mockTopicFeed,
		() => {
			mocked(searchSite).mockResolvedValue(SEARCH_PAGE_FIXTURE)
		},
	],
	parameters: { session: "visitor", tanstack: { router: { route: searchRoute, query: { q: "espresso" } } } },
} satisfies Meta<typeof SearchPage>
export default meta
export const Default: StoryObj<typeof meta> = {
	play: async ({ canvasElement }) => {
		// A handled router failure can render an error screen without a browser exception.
		const canvas = within(canvasElement)
		await expect(await canvas.findByRole("heading", { name: /search results for “espresso”/i })).toBeVisible()
		const searchResults = await canvas.findAllByText("Home espresso")
		await expect(searchResults[0]).toBeVisible()
	},
}
