import { toStoryPlatformDashboard } from "@carlnotes/core/lib/dashboardStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { PlatformDashboardPage } from "@/pages/PlatformDashboardPage"

// A fresh fixture cache per window keeps the full screen interactive without contacting a live API.
const meta = {
	title: "Dashboard/Weekly and Daily Specials",
	component: PlatformDashboardPage,
	parameters: { surface: "page" },
	args: { window: "week" },
	decorators: [
		(Story, { args }) => {
			const window = args.window
			const page = toStoryPlatformDashboard(window)
			const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
			client.setQueryData(["platformDashboard", window, "page"], page)
			for (const selection of ["finding", "topicPost", "video", "audio"]) {
				client.setQueryData(["platformDashboard", window, page.version, selection], {
					version: page.version,
					series: page.series,
				})
			}
			return (
				<QueryClientProvider client={client}>
					<Story />
				</QueryClientProvider>
			)
		},
	],
} satisfies Meta<typeof PlatformDashboardPage>
export default meta
type Story = StoryObj<typeof meta>
export const Week: Story = {}
export const Day: Story = { args: { window: "day" } }
