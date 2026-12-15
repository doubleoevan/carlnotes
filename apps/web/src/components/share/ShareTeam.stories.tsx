import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { fn } from "storybook/test"
import { ShareTeam } from "./ShareTeam"

// Public links, member invites and the private Team's disabled destinations.
const meta = {
	title: "Share/ShareTeam",
	component: ShareTeam,
	args: { teamId: "story-team", teamName: "Coffee", canInvite: true, isPublic: true, onClose: fn() },
	parameters: { session: "user" },
} satisfies Meta<typeof ShareTeam>
export default meta
export const Member: StoryObj<typeof meta> = {}
export const PrivateTeam: StoryObj<typeof meta> = { args: { isPublic: false, canInvite: false } }
