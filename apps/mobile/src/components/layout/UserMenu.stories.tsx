import { UserMenuItems } from "@carlnotes/core/components/UserMenuItems"
import type { Meta, StoryObj } from "@storybook/react-native"
import { USER_MENU_ELEMENTS, UserMenu } from "./UserMenu"

// the native counterpart of the web component
const meta = {
	title: "Layout/UserMenu",
	component: UserMenu,
	parameters: { webReference: "apps/web/src/components/layout/UserMenu.tsx at 375px" },
	args: {},
} satisfies Meta<typeof UserMenu>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

// The signed-in menu uses the native rows and selected treatment on both color schemes.
export const HomeSelected: Story = {
	render: () => (
		<UserMenuItems
			elements={USER_MENU_ELEMENTS}
			userId="story-reader"
			username="vienna"
			isAdmin={false}
			pathname="/"
			onNavigate={() => {}}
			onPlayTutorial={() => {}}
			onSignOut={() => {}}
		/>
	),
}
