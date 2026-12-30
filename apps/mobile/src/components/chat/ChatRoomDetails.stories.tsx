import { UPDATE_STORY_TOPIC_CHAT_ROOM } from "@carlnotes/core/lib/updateCountStoryFixtures"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ChatRoomDetails } from "./ChatRoomDetails"

const chatRoom = {
	...UPDATE_STORY_TOPIC_CHAT_ROOM,
	name: "Home espresso",
	teamName: "Coffee team",
	chatRoomMembers: [{ userId: "mira", username: "mira", avatarSource: null, avatarVersion: null }],
}
const meta = {
	title: "Chat/ChatRoomDetails",
	component: ChatRoomDetails,
	args: { chatRoom, onClose: () => {} },
	parameters: { webReference: "chat-chatoptionsmenu--current-topic" },
} satisfies Meta<typeof ChatRoomDetails>
export default meta
type Story = StoryObj<typeof meta>
export const CurrentTopic: Story = {}
export const CurrentTeam: Story = { args: { chatRoom: { ...chatRoom, topicId: null, name: chatRoom.teamName } } }
export const MoreMembers: Story = { args: { chatRoom: { ...chatRoom, additionalMemberCount: 2 } } }
