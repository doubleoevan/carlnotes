import { SEARCH_RESULT_KINDS } from "@carlnotes/contracts/search"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen, userEvent, waitFor } from "storybook/test"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { mockTopicFeed } from "../../../.storybook/fixtures/topicFeed"
import { SearchFilters } from "./SearchFilters"

// the Filters menu at the end of the search bar, with every kind of result on
const meta = {
	title: "Search/SearchFilters",
	component: SearchFilters,
	// render the provider inside the story's router, because the provider reads the route
	render: (args) => (
		<TopicFeedProvider>
			<div className="flex justify-end">
				<SearchFilters {...args} />
			</div>
		</TopicFeedProvider>
	),
	args: { searchResultKinds: new Set(SEARCH_RESULT_KINDS), onToggleSearchResultKind: fn() },
	beforeEach: mockTopicFeed,
	parameters: { session: "visitor" },
} satisfies Meta<typeof SearchFilters>
export default meta
type Story = StoryObj<typeof meta>

// each kind of Topic has its own choice with its icon, Releases after Skills
export const TopicKinds: Story = {
	play: async ({ args, canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Filters" }))
		for (const filterLabel of ["Topics", "Inspections", "Skills", "Releases"]) {
			const topicKindChoice = await screen.findByRole("button", { name: filterLabel })
			await waitFor(() => expect(topicKindChoice).toBeVisible())
		}
		await userEvent.click(screen.getByRole("button", { name: "Releases" }))
		await expect(args.onToggleSearchResultKind).toHaveBeenCalledWith("releases")
	},
}
