// Direct QA links prepare one story file so Nightshift can show a film while the full catalog is still loading.
import { type InitialSelection, start } from "@storybook/react-native"
import * as dashboardStories from "@/components/dashboard/Dashboard.stories"
import * as platformDashboardStories from "@/components/dashboard/PlatformDashboardScreen.stories"
import * as menuStories from "@/components/layout/UserMenu.stories"
import * as videoButtonStories from "@/components/podcast/PodcastEpisodeVideoButton.stories"
import * as videoStories from "@/components/podcast/TopicVideoDialog.stories"
import * as updatesStories from "@/components/social/NewsList.stories"
import * as teamStories from "@/components/team/TeamSections.stories"
import * as preview from "./preview"

const files = [
	{
		prefix: "dashboard-weekly-and-daily-specials",
		name: "PlatformDashboardScreen",
		directory: "dashboard",
		stories: platformDashboardStories,
	},
	{ prefix: "dashboard-dashboard", name: "Dashboard", directory: "dashboard", stories: dashboardStories },
	{ prefix: "podcast-topicvideodialog", name: "TopicVideoDialog", directory: "podcast", stories: videoStories },
	{
		prefix: "podcast-podcastepisodevideobutton",
		name: "PodcastEpisodeVideoButton",
		directory: "podcast",
		stories: videoButtonStories,
	},
	{ prefix: "layout-usermenu", name: "UserMenu", directory: "layout", stories: menuStories },
	{ prefix: "social-newslist", name: "NewsList", directory: "social", stories: updatesStories },
	{ prefix: "team-teamsections", name: "TeamSections", directory: "team", stories: teamStories },
]

export function createFocusedStorybook(storyId: string, theme: string | undefined) {
	const file = files.find((file) => storyId.startsWith(`${file.prefix}--`))
	if (!file) {
		return null
	}
	const name = `${file.name}.stories.tsx`
	const req = Object.assign(() => file.stories, { keys: () => [`./${name}`] })
	return start({
		annotations: [
			{ ...preview.default, initialGlobals: { backgrounds: { value: theme === "dark" ? "dark" : "light" } } },
		],
		storyEntries: [
			{
				directory: `../src/components/${file.directory}`,
				files: name,
				importPathMatcher: new RegExp(`${file.name}\\.stories\\.tsx$`),
				titlePrefix: "",
				req,
			},
		],
	}).getStorybookUI({ initialSelection: storyId as InitialSelection, onDeviceUI: false, shouldPersistSelection: false })
}
