import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, waitFor, within } from "storybook/test"
import { findVisibleByRole } from "../../../.storybook/play"
import { ChatOptionsMenu, type ChatRoomOption } from "./ChatOptionsMenu"
import { ChatPanelWidget } from "./ChatPanelWidget"

// a topic chat room beside the selected team chat room
const topicChatRoom: ChatRoomOption = {
	key: "home-espresso",
	name: "Home espresso",
	pageHref: "/topics/home-espresso/home-espresso",
	isActive: false,
	team: { teamId: "coffee-team", name: "Coffee team", avatarVersion: null },
	chatRoomMembers: [{ userId: "mira", username: "mira", avatarSource: null, avatarVersion: null }],
	onSelect: fn(),
}

// the same team's own chat room links to its team page
const teamChatRoom: ChatRoomOption = {
	...topicChatRoom,
	key: "coffee-team",
	name: topicChatRoom.team.name,
	pageHref: "/teams/coffee-team",
	isTeamChatRoom: true,
	isActive: true,
}

const meta = {
	title: "Chat/ChatOptionsMenu",
	component: ChatOptionsMenu,
	args: { chatRoomOptions: [topicChatRoom, teamChatRoom] },
	parameters: { surface: "card" },
} satisfies Meta<typeof ChatOptionsMenu>

export default meta
type Story = StoryObj<typeof meta>

const onPanelState = fn()

export const CurrentTopic: Story = {
	args: {
		isEnlarged: true,
		chatRoomOptions: [
			{ ...topicChatRoom, isActive: true },
			{ ...teamChatRoom, isActive: false },
		],
	},
	play: async ({ canvas, userEvent }) => {
		// hovering the closed switcher shows the current topic's link, holding team, and members
		const switcher = canvas.getByRole("button", { name: topicChatRoom.name })
		await userEvent.hover(switcher)
		const link = await findVisibleByRole("link", { name: topicChatRoom.name })
		const page = within(document.body)
		await expect(link).toHaveAttribute("href", topicChatRoom.pageHref)
		await expect(page.getByText(topicChatRoom.team.name)).toBeVisible()
		await expect(page.getByText("mira")).toBeVisible()
		await expect(switcher).toHaveAttribute("aria-expanded", "false")

		// the page link stays on screen even when the header spans the full panel
		const bounds = link.getBoundingClientRect()
		await expect(bounds.left).toBeGreaterThanOrEqual(0)
		await expect(bounds.right).toBeLessThanOrEqual(document.documentElement.clientWidth)
	},
}

export const CurrentTeam: Story = {
	render: (args) => (
		<ChatPanelWidget isChatRoom isEnlarged={false} chatRoomMenu={args} onPanelState={onPanelState}>
			{null}
		</ChatPanelWidget>
	),
	play: async ({ userEvent }) => {
		// reach the team page link from the header without opening the picker
		const switcher = await findVisibleByRole("button", { name: teamChatRoom.name })
		within(document.body).getByRole("button", { name: "Minimize" }).focus()
		await userEvent.tab()
		await expect(switcher).toHaveFocus()
		const link = await findVisibleByRole("link", { name: teamChatRoom.name })
		await expect(within(document.body).getByText("mira")).toBeVisible()
		if (window.matchMedia("(min-width: 640px)").matches) {
			await expect(link.getBoundingClientRect().right).toBeLessThan(switcher.getBoundingClientRect().left)
		}
		await userEvent.keyboard("{ArrowLeft}")
		await expect(link).toHaveFocus()
		await expect(link).toHaveAttribute("href", teamChatRoom.pageHref)

		// return focus to the header, then open the chat room picker
		await userEvent.keyboard("{Escape}")
		await expect(switcher).toHaveFocus()
		await expect(onPanelState).not.toHaveBeenCalled()
		await userEvent.keyboard("{Enter}")
		await findVisibleByRole("button", { name: topicChatRoom.name })
		await waitFor(() => expect(within(document.body).queryByRole("tooltip")).toBeNull())
	},
}

export const AllMembershipsPrivate: Story = {
	args: { chatRoomOptions: [{ ...teamChatRoom, chatRoomMembers: [], hiddenMemberCount: 1 }], isEnlarged: true },
	play: async ({ canvas, userEvent }) => {
		// show the count when all members keep their team membership private
		await userEvent.hover(canvas.getByRole("button", { name: teamChatRoom.name }))
		await findVisibleByRole("link", { name: teamChatRoom.name })
		await expect(within(document.body).getByText("1 hidden member")).toBeVisible()
	},
}

export const ScrollableMemberList: Story = {
	args: {
		isEnlarged: true,
		chatRoomOptions: [
			{
				...teamChatRoom,
				chatRoomMembers: Array.from({ length: 100 }, (_, index) => ({
					userId: String(index),
					username: `Reader ${index + 1}`,
					avatarSource: null,
					avatarVersion: null,
				})),
			},
		],
	},
	play: async ({ canvas, userEvent }) => {
		// the last member stays reachable without scrolling the header off screen
		await userEvent.hover(canvas.getByRole("button", { name: teamChatRoom.name }))
		const link = await findVisibleByRole("link", { name: teamChatRoom.name })
		const lastMember = within(document.body).getByText("Reader 100")
		lastMember.scrollIntoView({ block: "nearest" })
		await expect(lastMember.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
		link.scrollIntoView({ block: "nearest" })
	},
}

export const TopicLink: Story = {
	play: async ({ canvas, userEvent }) => {
		// open the picker and reach the Topic link with the keyboard
		const switcher = canvas.getByRole("button", { name: "Coffee team" })
		await userEvent.click(switcher)
		const page = within(document.body)
		const chatRoomButton = await page.findByRole("button", { name: topicChatRoom.name })
		await userEvent.tab()
		await expect(chatRoomButton).toHaveFocus()
		await userEvent.keyboard("{ArrowLeft}")
		const link = await page.findByRole("link", { name: topicChatRoom.name })
		await expect(link).toHaveFocus()
		await expect(link).toHaveAttribute("href", topicChatRoom.pageHref)

		// verify that activating the link preserves the open picker and current chat
		await userEvent.keyboard("{Enter}")
		await expect(topicChatRoom.onSelect).not.toHaveBeenCalled()
		await expect(switcher).toHaveAttribute("aria-expanded", "true")
	},
}
