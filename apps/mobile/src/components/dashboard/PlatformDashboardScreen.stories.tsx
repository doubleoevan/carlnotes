import { toStoryPlatformDashboard } from "@carlnotes/core/lib/dashboardStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Dimensions, View } from "react-native"
import { PlatformDashboardScreen } from "./PlatformDashboardScreen"

// A fresh fixture cache per window keeps the full screen interactive without contacting a live API.
const meta: Meta<typeof PlatformDashboardScreen> = {
	title: "Dashboard/Weekly and Daily Specials",
	component: PlatformDashboardScreen,
	parameters: { surface: "page", layout: "fullscreen" },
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
					<View
						className="flex-1 self-center"
						style={{
							width: Math.min(Dimensions.get("window").width, Dimensions.get("window").width >= 768 ? 1024 : 375),
						}}
					>
						<Story />
					</View>
				</QueryClientProvider>
			)
		},
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Week: Story = {}
export const Day: Story = { args: { window: "day" } }
