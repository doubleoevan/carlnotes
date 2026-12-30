import { toSessionAvatarVersion } from "@carlnotes/contracts/avatars"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { toTeamPath } from "@carlnotes/contracts/seo"
import { loadOlderChatRooms, reloadChatRooms } from "@carlnotes/core/hooks/useUpdateBadges"
import { toChatKey, toPrivateChatPage } from "@carlnotes/core/lib/chatConversations"
import { selectChat } from "@carlnotes/core/stores/chatConversationStore"
import { useHasChatRoomsLoadFailed } from "@carlnotes/core/stores/chatRoomStore"
import { router } from "expo-router"
import { View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { LoadFailedNotice } from "@/components/common/LoadFailedNotice"
import { Text } from "@/components/primitives/text"
import { useIsKeyboardVisible } from "@/hooks/useIsKeyboardVisible"
import { ChatPanelWidget } from "./ChatPanelWidget"
import { ChatRoomDetails } from "./ChatRoomDetails"
import { ChatRoomPanel } from "./ChatRoomPanel"
import { PrivateChatPanel } from "./PrivateChatPanel"
import { type ChatPageState, type ChatScreenProps, useChatPage } from "./useChatPage"

/**
 * Opens the page's shared room first, keeping its private conversation one choice away.
 */
export function ChatScreen(chatScreenProps: ChatScreenProps) {
	const { topicId, teamId } = chatScreenProps
	const chatPageState = useChatPage(chatScreenProps)
	// return to the originating screen with its list position intact
	const handleClose = (): void => {
		if (router.canGoBack()) {
			router.back()
			return
		}
		if (topicId) {
			router.replace(`/topics/${topicId}`)
			return
		}
		router.replace(teamId ? toTeamPath(teamId) : "/")
	}
	return (
		<ChatPanelWidget onClose={handleClose}>
			<ChatScreenContent state={chatPageState} />
		</ChatPanelWidget>
	)
}

// keep loading and access gates outside the mounted conversation state
function ChatScreenContent({ state: chatPageState }: { state: ChatPageState }) {
	// leave typing room at larger text sizes while retaining the conversation in its selector
	const isKeyboardVisible = useIsKeyboardVisible()
	// whether the chat rooms read failed
	const hasChatRoomsLoadFailed = useHasChatRoomsLoadFailed()
	// the page's state, with the Topic Post whose screen opened the chat, which its Topic's private chat asks about
	const {
		query: chatPageQuery,
		session,
		accountId,
		userId,
		choices: chatChoices,
		selectedId: selectedChatId,
		name: chatName,
		chatTopicPost,
	} = chatPageState
	if (chatPageQuery.isError) {
		return (
			<LoadFailedNotice
				className="p-3"
				message="Carl could not open this conversation."
				retryLabel="Retry conversation"
				onRetry={() => void chatPageQuery.refetch()}
			/>
		)
	}
	if (chatPageQuery.isPending || accountId !== userId) {
		return <CoffeeLoading />
	}
	if (!chatPageQuery.data.isVisible) {
		return <Text className="p-3 text-muted-foreground">This conversation is unavailable.</Text>
	}
	return (
		<>
			{/* conversation selector */}
			<View className="gap-2 px-3 pb-2">
				{!isKeyboardVisible && (
					<Text className="text-sm text-muted-foreground" numberOfLines={2}>
						{chatName}
					</Text>
				)}
				<ChoiceSelect
					label="Choose conversation"
					presentation="sheet"
					numberOfLines={isKeyboardVisible ? 1 : undefined}
					value={toChatKey(selectedChatId ?? null)}
					options={chatChoices.map(({ chatRoom, ...choice }) => ({
						value: toChatKey(choice.id),
						label: choice.label,
						icon: choice.icon,
						badge: choice.badge,
						numberOfLines: choice.numberOfLines,
						renderDetails: chatRoom
							? (onClose) => <ChatRoomDetails chatRoom={chatRoom} onClose={onClose} />
							: undefined,
					}))}
					onChange={(chatKey) => selectChat(chatChoices.find((choice) => toChatKey(choice.id) === chatKey)?.id ?? null)}
					onOpen={() => void reloadChatRooms()}
					onEndReached={() => void loadOlderChatRooms()}
				/>
			</View>
			{/* failed conversations read */}
			{!selectedChatId && hasChatRoomsLoadFailed && (
				<LoadFailedNotice
					className="p-3"
					message="Your conversations didn't load."
					retryLabel="Retry loading conversations"
					onRetry={() => void reloadChatRooms()}
				/>
			)}
			{/* empty conversation. the new-topic chat is always a choice */}
			{!selectedChatId && !hasChatRoomsLoadFailed && (
				<Text className="p-3 text-sm text-muted-foreground">Choose a conversation to talk with Carl.</Text>
			)}
			{/* selected conversation */}
			{selectedChatId &&
				session &&
				(selectedChatId.kind === "room" ? (
					<ChatRoomPanel
						key={`${userId}:${toChatKey(selectedChatId)}`}
						topicId={selectedChatId.topicId}
						teamId={selectedChatId.teamId}
						loadedTeam={chatPageQuery.data.pageContext?.team}
						userId={session.user.id}
						name={chatName}
						isAdmin={isAdminRole(session.user.role)}
					/>
				) : (
					<PrivateChatPanel
						key={`${userId}:${toChatKey(selectedChatId)}`}
						page={toPrivateChatPage(selectedChatId, chatTopicPost)}
						name={chatName}
						author={{
							userId: session.user.id,
							username: session.user.username ?? session.user.name,
							avatarVersion: toSessionAvatarVersion(session.user),
						}}
					/>
				))}
		</>
	)
}
