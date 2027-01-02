import { ApiResponseError } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { collectProfileTeamStatuses, fetchProfile } from "@carlnotes/client/profileClient"
import { fetchTeamPage } from "@carlnotes/client/teamClient"
import { fetchTopicPage } from "@carlnotes/client/topicClient"
import { toTeamAvatarImagePath } from "@carlnotes/contracts/avatars"
import type { ChatRoom } from "@carlnotes/contracts/chat"
import { toChatMentionCount } from "@carlnotes/contracts/chat"
import type { TeamPageResponse } from "@carlnotes/contracts/teams"
import { reloadChatRooms } from "@carlnotes/core/hooks/useUpdateBadges"
import {
	type ChatId,
	type ChatPageContext,
	toChatKey,
	toChatRoomMenuOrder,
	toPrivateChatId,
	toPrivateChatIdLabel,
	toPrivateChatName,
	toProfileChatContext,
} from "@carlnotes/core/lib/chatConversations"
import { NEW_TOPIC_CHAT_COPY } from "@carlnotes/core/lib/chatCopy"
import {
	activateChatAccount,
	selectChat,
	setChatId,
	startEditingTopic,
	useChatConversation,
} from "@carlnotes/core/stores/chatConversationStore"
import { toChatRooms, useChatRooms } from "@carlnotes/core/stores/chatRoomStore"
import { useChatTopicPost } from "@carlnotes/core/stores/topicPostChatStore"
import { type UseQueryResult, useQuery } from "@tanstack/react-query"
import { LockKeyhole, Plus } from "lucide-react-native"
import { type ComponentProps, useEffect, useRef } from "react"
import { Avatar } from "@/components/branding/Avatar"
import { HostAvatar } from "@/components/branding/HostAvatar"
import type { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { CountBadge } from "@/components/common/CountBadge"
import { useTopicFeed } from "@/providers/TopicFeedProvider"
import { type NewTopicChatId, toChatScreenTopicPost, toInitialChatId } from "./chatNavigation"

// the page that opened the conversation, the team whose chat room a badge named, and a new-topic chat asked for
export type ChatScreenProps = {
	topicId?: string
	teamId?: string
	profileUserId?: string
	chatTeamId?: string
	newTopicChatId?: NewTopicChatId
	isEditingTopic?: boolean
	// whether the screen opens on the topic's private chat, as the chat launcher on a Topic Post's screen asks
	isPrivateChat?: boolean
}

// loaded page access, conversation choices, and the selected account
type ChatPageData = {
	pageContext: (ChatPageContext & { team?: TeamPageResponse }) | null
	isVisible: boolean
}
type ChatChoice = { id: ChatId; chatRoom?: ChatRoom } & Pick<
	ComponentProps<typeof ChoiceSelect>["options"][number],
	"label" | "icon" | "badge" | "numberOfLines"
>
export type ChatPageState = {
	query: UseQueryResult<ChatPageData, Error>
	session: ReturnType<ReturnType<typeof authClient>["useSession"]>["data"]
	accountId: string | null
	userId: string | undefined
	choices: ChatChoice[]
	selectedId: ChatId | undefined
	name: string
	// the Topic Post whose screen opened the chat, which its Topic's private chat asks about
	chatTopicPost: ReturnType<typeof useChatTopicPost>
}

/**
 * Reads account-scoped page access before selecting the initial shared conversation.
 */
export function useChatPage({
	topicId,
	teamId,
	profileUserId,
	chatTeamId,
	newTopicChatId,
	isEditingTopic = false,
	isPrivateChat = false,
}: ChatScreenProps): ChatPageState {
	// read access for this account, and the rooms into the shared store, before mounting a conversation
	const { data: session } = authClient().useSession()
	const { accountId, chatId } = useChatConversation()
	const { topicFeed } = useTopicFeed()
	const userId = session?.user.id
	const chatPageQuery = useQuery({
		queryKey: ["chat-page", userId, topicId, teamId, profileUserId],
		enabled: Boolean(userId),
		// share the page read within this open chat, then refresh membership on the next open
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 0,
		queryFn: async () => {
			const [pageContext] = await Promise.all([
				loadChatPageContext({ topicId, teamId, profileUserId, userId }),
				reloadChatRooms(topicId, teamId ?? chatTeamId),
			])
			return { pageContext, isVisible: pageContext !== null }
		},
	})

	// select the initial conversation once page access resolves, on the rooms the store holds then
	const chatRooms = useChatRooms()
	const isPageLoaded = chatPageQuery.data !== undefined
	const pageContext = chatPageQuery.data?.pageContext
	// the route params build a new object each render, so the effect follows the new-topic chat's key
	const newTopicChatKey = newTopicChatId ? toChatKey(newTopicChatId) + (newTopicChatId.initialTeam?.teamId ?? "") : ""
	const newTopicChatIdRef = useRef(newTopicChatId)
	newTopicChatIdRef.current = newTopicChatId
	// biome-ignore lint/correctness/useExhaustiveDependencies: the new-topic chat key replaces its object in the dependencies
	useEffect(() => {
		if (!isPageLoaded || !userId) {
			return
		}
		activateChatAccount(userId)
		selectChat(
			toInitialChatId({
				rooms: toChatRooms(),
				topicId,
				teamId,
				chatTeamId,
				pageContext,
				newTopicChatId: newTopicChatIdRef.current,
				isEditingTopic,
				isPrivateChat,
			}),
		)
		// an Edit topic choice marks the topic as being edited, as the web's does
		if (isEditingTopic && topicId) {
			startEditingTopic(topicId)
		}
		return () => setChatId(null)
	}, [isPageLoaded, userId, topicId, teamId, chatTeamId, pageContext, newTopicChatKey, isEditingTopic, isPrivateChat])

	// the conversations to choose from, with the private chat named for the Topic Post whose screen opened the chat
	const chatTopicPost = toChatScreenTopicPost(useChatTopicPost(), isPrivateChat)
	const topics = [
		...new Map(
			(
				topicFeed?.sections.flatMap<{ id: string; name: string }>(
					(section) => section.topicChoices ?? section.topics,
				) ?? []
			).map((topic) => [topic.id, topic]),
		).values(),
	]
	const chatChoices = toChatChoices({
		chatId,
		pageContext: pageContext ?? null,
		chatRooms,
		chatTopicPost,
		topics,
		hasTopicChoices: !topicId && !teamId && !chatRooms.length,
	})
	// resolve the selected conversation and its name
	const selectedChatId = chatChoices.find((choice) => toChatKey(choice.id) === toChatKey(chatId))?.id
	const selectedChatRoom = chatRooms.find(
		(chatRoom) =>
			selectedChatId?.kind === "room" &&
			chatRoom.teamId === selectedChatId.teamId &&
			chatRoom.topicId === selectedChatId.topicId,
	)
	const selectedTopic = topics.find((topic) => topic.id === selectedChatId?.topicId)
	const privateChatName =
		selectedChatId?.kind === "private" ? toPrivateChatName(selectedChatId, chatRooms, pageContext ?? null) : ""
	const chatName = selectedChatRoom?.name ?? selectedTopic?.name ?? privateChatName
	return {
		query: chatPageQuery,
		session,
		accountId,
		userId,
		choices: chatChoices,
		selectedId: selectedChatId,
		name: chatName,
		chatTopicPost,
	}
}

// read page access and the same profile preferences used by the web launcher
async function loadChatPageContext({
	topicId,
	teamId,
	profileUserId,
	userId,
}: ChatScreenProps & { userId?: string }): Promise<(ChatPageContext & { team?: TeamPageResponse }) | null> {
	const pageContext: ChatPageContext = { topicId: topicId ?? null, teamId: teamId ?? null, name: "", joinTeam: null }
	if (topicId) {
		// read Topic access and its name
		const topicPage = await fetchTopicPage(topicId)
		return topicPage.status === "visible" ? { ...pageContext, name: topicPage.topic.name } : null
	}
	if (teamId) {
		// read Team access and its members
		const teamPage = await fetchTeamPage(teamId)
		return teamPage.status === "visible" ? { ...pageContext, name: teamPage.team.name, team: teamPage.team } : null
	}
	if (!profileUserId) {
		return pageContext
	}

	// retain the web fallback if shared-team status is unavailable. a response that did not match its contract fails
	// the page
	const [profile, profileTeamStatuses] = await Promise.all([
		fetchProfile(profileUserId),
		collectProfileTeamStatuses(profileUserId).catch((error: unknown) => {
			if (error instanceof ApiResponseError) {
				throw error
			}
			return []
		}),
	])
	return toProfileChatContext({ profile, profileTeamStatuses, isOwnProfile: profileUserId === userId })
}

// the private chat, the new-topic chat, the rooms, and, for a user with no room and no page, their Feed's topics
function toChatChoices({
	chatId,
	pageContext,
	chatRooms,
	chatTopicPost,
	topics,
	hasTopicChoices,
}: {
	chatId: ChatId | null
	pageContext: ChatPageContext | null
	chatRooms: ChatRoom[]
	chatTopicPost: ReturnType<typeof useChatTopicPost>
	topics: { id: string; name: string }[]
	hasTopicChoices: boolean
}): ChatChoice[] {
	// retain page-specific private chat, or offer the selected room's Team conversation. the new-topic chat has its own
	// option, keeping the team a team page gave it
	const pagePrivateChatId = toPrivateChatId(pageContext, chatId) ?? (chatId?.kind === "private" ? chatId : null)
	const privateChatId = pagePrivateChatId?.kind === "private" && !pagePrivateChatId.newTopic ? pagePrivateChatId : null
	const newTopicChoiceId: ChatId =
		chatId?.kind === "private" && chatId.newTopic ? chatId : { kind: "private", newTopic: true }
	return [
		...(privateChatId && !hasTopicChoices
			? [
					{
						id: privateChatId,
						// the private chat's label names what it is about, on one line
						label: toPrivateChatIdLabel(privateChatId, { chatRooms, pageContext, chatTopicPost }),
						numberOfLines: 1,
						icon: <HostAvatar speaker="host" size={20} />,
					},
				]
			: []),
		{ id: newTopicChoiceId, label: NEW_TOPIC_CHAT_COPY.name, icon: Plus },
		...toChatRoomMenuOrder(chatRooms).map((chatRoom) => ({
			chatRoom,
			id: { kind: "room", topicId: chatRoom.topicId, teamId: chatRoom.teamId } as ChatId,
			label: chatRoom.topicId ? `${chatRoom.name} · ${chatRoom.teamName}` : chatRoom.teamName,
			// the room's unread chat mentions, as the web's room list counts them
			badge:
				chatRoom.chatMentions.length > 0 ? (
					<CountBadge count={toChatMentionCount(chatRoom.chatMentions)} className="text-xs" />
				) : undefined,
			icon: (
				<Avatar
					ownerId={chatRoom.teamId}
					name={chatRoom.teamName}
					size={20}
					imageUrl={
						chatRoom.teamAvatarVersion ? toTeamAvatarImagePath(chatRoom.teamId, chatRoom.teamAvatarVersion) : null
					}
				/>
			),
		})),
		...(hasTopicChoices
			? topics.map((topic) => ({
					id: { kind: "private", topicId: topic.id } as ChatId,
					label: topic.name,
					icon: LockKeyhole,
				}))
			: []),
	]
}
