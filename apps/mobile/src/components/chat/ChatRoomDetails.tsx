import type { ChatRoom } from "@carlnotes/contracts/chat"
import {
	type ChatRoomDetailsElements,
	ChatRoomDetails as SharedChatRoomDetails,
} from "@carlnotes/core/components/ChatRoomDetails"
import { toChatRoomPageHref } from "@carlnotes/core/lib/chatConversations"
import { View } from "react-native"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Text } from "@/components/primitives/text"

/**
 * Show the web tooltip's content within the conversation sheet without changing rooms.
 */
export function ChatRoomDetails({ chatRoom, onClose }: { chatRoom: ChatRoom; onClose: () => void }) {
	return (
		<View className="mx-2 gap-1 rounded-lg bg-muted p-3">
			<SharedChatRoomDetails {...chatRoom} elements={CHAT_ROOM_DETAIL_ELEMENTS}>
				<AnchorLink
					href={toChatRoomPageHref(chatRoom)}
					accessibilityLabel={chatRoom.name}
					onPress={onClose}
					className="min-h-12 justify-center"
				>
					<Text className="text-sm font-semibold text-link underline">{chatRoom.name}</Text>
				</AnchorLink>
			</SharedChatRoomDetails>
		</View>
	)
}

const CHAT_ROOM_DETAIL_ELEMENTS: ChatRoomDetailsElements = {
	TeamName: ({ name }) => <Text className="text-xs text-muted-foreground">{name}</Text>,
	Members: ({ children }) => <View className="mt-1.5 gap-1">{children}</View>,
	Member: ({ userId, username, avatarVersion }) => (
		<View className="flex-row items-center gap-1.5">
			<Avatar ownerId={userId} name={username} size={16} imageUrl={toUserAvatarImagePath(userId, avatarVersion)} />
			<Text className="shrink text-sm">{username}</Text>
		</View>
	),
	Count: ({ text }) => <Text className="mt-1.5 text-sm">{text}</Text>,
}
