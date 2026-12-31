import { UserMenuItems } from "@carlnotes/core/components/UserMenuItems"
import { UPDATE_STORY_MENU_BADGES } from "@carlnotes/core/lib/updateCountStoryFixtures"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { USER_MENU_ELEMENTS, UserMenu } from "./UserMenu"

const meta: Meta<typeof UserMenu> = {
	title: "Layout/UserMenu",
	component: UserMenu,
	parameters: { webReference: "apps/web/src/components/layout/UserMenu.tsx at 375px" },
	decorators: [
		(Story) => (
			<ScrollView className="w-full" contentContainerClassName="gap-2">
				<Story />
			</ScrollView>
		),
	],
	args: {},
}
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

const STORY_USER_MENU_PROPS = {
	elements: USER_MENU_ELEMENTS,
	profile: { userId: "story-reader", username: "vienna", avatarVersion: null, avatarSource: null },
	onNavigate: () => {},
	onPlayTutorial: () => {},
	onSignOut: () => {},
}

export const HomeSelected: Story = {
	render: () => <UserMenuItems {...STORY_USER_MENU_PROPS} isAdmin={false} pathname="/" />,
}

// include a selected Activity row and enough reports to shorten the Admin count
export const WithUpdates: Story = {
	render: () => (
		<UserMenuItems {...STORY_USER_MENU_PROPS} isAdmin pathname="/activity" updateBadges={UPDATE_STORY_MENU_BADGES} />
	),
}
