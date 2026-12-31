// Direct QA links prepare one story file so Nightshift can show a film while the full catalog is still loading.
import { type InitialSelection, start } from "@storybook/react-native"
import * as linkPreviewCardStories from "@/components/common/LinkPreviewCard.stories"
import * as dashboardStories from "@/components/dashboard/Dashboard.stories"
import * as platformDashboardStories from "@/components/dashboard/PlatformDashboardScreen.stories"
import * as inspectionTopicSectionStories from "@/components/inspection/InspectionTopicSection.stories"
import * as menuStories from "@/components/layout/UserMenu.stories"
import * as transcriptStories from "@/components/podcast/PodcastEpisodeTranscript.stories"
import * as videoButtonStories from "@/components/podcast/PodcastEpisodeVideoButton.stories"
import * as videoStories from "@/components/podcast/TopicVideoDialog.stories"
import * as shareTopicStories from "@/components/share/ShareTopic.stories"
import * as topicUpdatesListStories from "@/components/social/TopicUpdatesList.stories"
import * as topicSubscriptionsTableStories from "@/components/table/TopicSubscriptionsTable.stories"
import * as teamStories from "@/components/team/TeamSections.stories"
import * as editTopicStories from "@/components/topic/EditTopicModal.stories"
import * as skillStories from "@/components/topic/SkillTopicSection.stories"
import * as topicPostActionBarStories from "@/components/topicPost/TopicPostActionBar.stories"
import * as topicPostCardStories from "@/components/topicPost/TopicPostCard.stories"
import * as topicPostEditorStories from "@/components/topicPost/TopicPostEditor.stories"
import * as topicPostInfoStories from "@/components/topicPost/TopicPostInfo.stories"
import * as topicPostPageStories from "@/components/topicPost/TopicPostPage.stories"
import * as preview from "./preview"

const files = [
	{
		prefix: "podcast-podcastepisodetranscript",
		name: "PodcastEpisodeTranscript",
		directory: "podcast",
		stories: transcriptStories,
	},
	{ prefix: "topic-edittopicmodal", name: "EditTopicModal", directory: "topic", stories: editTopicStories },
	{ prefix: "topic-skilltopicsection", name: "SkillTopicSection", directory: "topic", stories: skillStories },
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
	{
		prefix: "inspection-inspectiontopicsection",
		name: "InspectionTopicSection",
		directory: "inspection",
		stories: inspectionTopicSectionStories,
	},
	{ prefix: "share-sharetopic", name: "ShareTopic", directory: "share", stories: shareTopicStories },
	{
		prefix: "table-topicsubscriptionstable",
		name: "TopicSubscriptionsTable",
		directory: "table",
		stories: topicSubscriptionsTableStories,
	},
	{ prefix: "layout-usermenu", name: "UserMenu", directory: "layout", stories: menuStories },
	{
		prefix: "social-topicupdateslist",
		name: "TopicUpdatesList",
		directory: "social",
		stories: topicUpdatesListStories,
	},
	{ prefix: "team-teamsections", name: "TeamSections", directory: "team", stories: teamStories },
	{ prefix: "common-linkpreviewcard", name: "LinkPreviewCard", directory: "common", stories: linkPreviewCardStories },
	{
		prefix: "topicpost-topicpostactionbar",
		name: "TopicPostActionBar",
		directory: "topicPost",
		stories: topicPostActionBarStories,
	},
	{ prefix: "topicpost-topicpostcard", name: "TopicPostCard", directory: "topicPost", stories: topicPostCardStories },
	{
		prefix: "topicpost-topicposteditor",
		name: "TopicPostEditor",
		directory: "topicPost",
		stories: topicPostEditorStories,
	},
	{ prefix: "topicpost-topicpostinfo", name: "TopicPostInfo", directory: "topicPost", stories: topicPostInfoStories },
	{ prefix: "topicpost-topicpostpage", name: "TopicPostPage", directory: "topicPost", stories: topicPostPageStories },
]

export function createFocusedStorybook(storyId: string, theme: string | undefined) {
	// the stories file the story id names, or none for another story
	const file = files.find((file) => storyId.startsWith(`${file.prefix}--`))
	if (!file) {
		return null
	}
	// a story index of that one file, started in the theme's background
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
