import { authClient } from "@carlnotes/client/authClient"
import { fetchChatRooms } from "@carlnotes/client/chatRoomClient"
import type { ChatRoom } from "@carlnotes/contracts/chat"
import { toTeamPath, toTopicPath } from "@carlnotes/contracts/seo"
import { useCommentMentionsLoad } from "@carlnotes/core/hooks/useCommentMentionsLoad"
import { useUpdateBadges } from "@carlnotes/core/hooks/useUpdateBadges"
import {
	toChatRoomMenuOrder,
	toPrivateChatId,
	toPrivateChatIdLabel,
	toPrivateChatName,
	toPrivateChatPage,
} from "@carlnotes/core/lib/chatConversations"
import { VISITOR_CHAT_COPY } from "@carlnotes/core/lib/chatCopy"
import { activateChatAccount, toCurrentChatAccountGuard } from "@carlnotes/core/stores/chatConversationStore"
import {
	setChatRooms,
	toFirstChatMention,
	useAllChatMentions,
	useChatRooms,
} from "@carlnotes/core/stores/chatRoomStore"
import { useChatTopicPost } from "@carlnotes/core/stores/topicPostChatStore"
import { useLocation, useNavigate } from "@tanstack/react-router"
import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { Button } from "@/components/primitives/button"
import { toSignupNavigation } from "@/components/session/signupPrompts"
import { JoinTeamButton } from "@/components/team/JoinTeamButton"
import { useSearchParams } from "@/hooks/useSearchParams"
import { isWideScreen } from "@/lib/utils"
import {
	type ChatId,
	type ChatPageContext,
	type ChatPanelState,
	isPageChatRoom,
	isSameChat,
	setChatId,
	setChatIdAtChatMessage,
	setChatPanelState,
	toDefaultChatId,
	useChatPanel,
} from "@/stores/chatPanelStore"
import { ChatCallToActionPanel } from "./ChatCallToActionPanel"
import type { ChatRoomOption } from "./ChatOptionsMenu"
import { ChatLoadingPanel, ChatPill } from "./ChatPanelWidget"

const loadChatRoomPanel = () => import("./ChatRoomPanel").then((module) => ({ default: module.ChatRoomPanel }))
const ChatRoomPanel = lazy(loadChatRoomPanel)
const loadPrivateChatPanel = () => import("./PrivateChatPanel").then((module) => ({ default: module.PrivateChatPanel }))
const PrivateChatPanel = lazy(loadPrivateChatPanel)

/**
 * The chat menu's dropdown options, one option for each chat room the user can open plus an option to join the page's team.
 */
function toChatRoomOptions(
	chatRoomOptions: ChatRoom[],
	chatId: ChatId | null,
	pageContext: ChatPageContext | null,
): ChatRoomOption[] {
	const chatRoomChoices: ChatRoomOption[] = chatRoomOptions.map((chatRoomOption) => ({
		key: `${chatRoomOption.topicId ?? "team"}:${chatRoomOption.teamId}`,
		name: chatRoomOption.name,
		pageHref: chatRoomOption.topicId
			? toTopicPath({ id: chatRoomOption.topicId, name: chatRoomOption.name })
			: toTeamPath(chatRoomOption.teamId),
		team: {
			teamId: chatRoomOption.teamId,
			name: chatRoomOption.teamName,
			avatarVersion: chatRoomOption.teamAvatarVersion,
		},
		isHighlighted: isPageChatRoom(chatRoomOption, pageContext),
		isTeamRoom: chatRoomOption.topicId === null,
		isActive: isSameChat(chatId, {
			kind: "room",
			teamId: chatRoomOption.teamId,
			topicId: chatRoomOption.topicId,
		}),
		chatMentions: chatRoomOption.chatMentions,
		chatRoomMembers: chatRoomOption.chatRoomMembers,
		onSelect: () => {
			// open the chat room at its earliest chat mention, if any, so reading forward passes the rest in order
			const chatId: ChatId = { kind: "room", teamId: chatRoomOption.teamId, topicId: chatRoomOption.topicId }
			const firstChatMention = toFirstChatMention(chatRoomOption.chatMentions)
			if (firstChatMention) {
				setChatIdAtChatMessage(chatId, firstChatMention.chatMessageId)
				return
			}
			setChatId(chatId)
		},
	}))

	// add the join team option, which opens the join panel, if the page's team has no chat room in the list
	const joinTeam = pageContext?.joinTeam
	if (!joinTeam || chatRoomOptions.some((room) => room.teamId === joinTeam.teamId)) {
		return toChatRoomMenuOrder(chatRoomChoices)
	}
	const joinChatId: ChatId = {
		kind: "room",
		teamId: joinTeam.teamId,
		topicId: pageContext?.topicId ?? null,
	}
	chatRoomChoices.push({
		key: `join:${joinTeam.teamId}`,
		name: joinTeam.name,
		pageHref: toTeamPath(joinTeam.teamId),
		team: { teamId: joinTeam.teamId, name: joinTeam.name, avatarVersion: joinTeam.avatarVersion },
		isActive: isSameChat(chatId, joinChatId),
		onSelect: () => setChatId(joinChatId),
	})
	return toChatRoomMenuOrder(chatRoomChoices)
}

// the menu handler that opens the new-topic chat: for a signed-in user, and left out of that chat's own menu
function toOpenNewTopicChat(isSignedIn: boolean, chatId: ChatId | null): (() => void) | undefined {
	if (!isSignedIn || (chatId?.kind === "private" && chatId.newTopic)) {
		return undefined
	}
	return () => setChatId({ kind: "private", newTopic: true })
}

// whether the panel already opened for an empty feed this page load. a user who closes it is left alone
let hasOpenedOnEmptyUserTopicFeed = false

// an empty feed opens the panel on the new-topic chat by itself, once per page load
function useOpenNewTopicChatOnEmptyFeed(pageContext: ChatPageContext | null, panelState: ChatPanelState): void {
	const isUserTopicFeedEmpty = Boolean(pageContext?.isUserTopicFeedEmpty)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the panel state is read once on arrival, so a close stays closed
	useEffect(() => {
		if (isUserTopicFeedEmpty && panelState === "collapsed" && !hasOpenedOnEmptyUserTopicFeed) {
			hasOpenedOnEmptyUserTopicFeed = true
			setChatId({ kind: "private", newTopic: true })
			setChatPanelState(isWideScreen() ? "open" : "enlarged")
		}
	}, [isUserTopicFeedEmpty])
}

// the read of the chat rooms for the dropdown menu, and whether the user's list has loaded yet
function useChatRoomsLoad(userId: string | undefined): { hasLoadedChatRooms: boolean; updateChatRooms: () => void } {
	const [hasLoadedChatRooms, setHasLoadedChatRooms] = useState(false)
	useEffect(() => activateChatAccount(userId ?? null), [userId])
	const updateChatRooms = useCallback((): void => {
		if (!userId) {
			setChatRooms([])
			setHasLoadedChatRooms(true)
			return
		}
		// ignore rooms returned for a replaced account
		const isCurrentChatAccount = toCurrentChatAccountGuard()
		fetchChatRooms()
			.then((chatRooms) => {
				if (isCurrentChatAccount()) {
					setChatRooms(chatRooms)
				}
			})
			.catch(() => {
				if (isCurrentChatAccount()) {
					setChatRooms([])
				}
			})
			.finally(() => {
				if (isCurrentChatAccount()) {
					setHasLoadedChatRooms(true)
				}
			})
	}, [userId])
	useEffect(() => {
		// a user change starts the list over. the badge poll's first read loads a user's rooms, so only a visitor's
		// empty list is set here
		setHasLoadedChatRooms(false)
		if (!userId) {
			updateChatRooms()
		}
	}, [userId, updateChatRooms])
	return { hasLoadedChatRooms, updateChatRooms }
}

// opens the chat room of the team that a chat mention badge's link names, on the topic the page shows
function useOpenLinkedChatRoom(pageContext: ChatPageContext | null): void {
	const linkedTeamId = useSearchParams().get("chat")
	const linkedTopicId = pageContext?.topicId ?? null
	useEffect(() => {
		if (linkedTeamId) {
			setChatId({ kind: "room", teamId: linkedTeamId, topicId: linkedTopicId })
		}
	}, [linkedTeamId, linkedTopicId])
}

/**
 * The one chat panel that every page in the layout shares.
 */
export function AppChatPanel() {
	const { data: session } = authClient().useSession()
	const { panelState, chatId, pageContext } = useChatPanel()
	// the Topic Post whose page is open, which its Topic's private chat asks about
	const chatTopicPost = useChatTopicPost()
	// the chat rooms, each with the user's unread chat mentions in it, and whether their list has loaded yet
	const chatRooms = useChatRooms()
	const userId = session?.user.id
	const { hasLoadedChatRooms, updateChatRooms } = useChatRoomsLoad(userId)

	// poll the chat mention count, the topic invitation badges, and an admin's open report count while the tab is visible
	// and online
	useUpdateBadges(userId, updateChatRooms)

	// read the user's unseen Comment Mentions as each page loads, and never on a timer
	const pathname = useLocation({ select: (location) => location.pathname })
	useCommentMentionsLoad(userId, pathname)

	// a chat mention badge links to its team or topic page
	useOpenLinkedChatRoom(pageContext)

	// a default chat id is picked only when nothing is selected yet. a visitor picks nothing unless the page
	// offers a team to join. a user on a Topic Post's page picks the chat about that post
	const userChatTopicPost = session ? chatTopicPost : null
	const pickDefaultChat = useCallback((): void => {
		if (chatId || !(session || pageContext?.joinTeam)) {
			return
		}
		const defaultChatId = toDefaultChatId(pageContext, chatRooms, userChatTopicPost)
		if (defaultChatId) {
			setChatId(defaultChatId)
		}
	}, [chatId, session, pageContext, chatRooms, userChatTopicPost])

	// the chat about a Topic Post needs no chat room, so it opens before the chat rooms load
	const openPanel = (): void => {
		if (hasLoadedChatRooms || userChatTopicPost) {
			pickDefaultChat()
		}
		// a phone has no room for a docked panel beside the page, so it opens over it
		setChatPanelState(isWideScreen() ? "open" : "enlarged")
	}

	// pick the default chat for an open panel once the chat rooms load. a panel opened earlier has nothing selected
	useEffect(() => {
		if (panelState !== "collapsed" && hasLoadedChatRooms) {
			pickDefaultChat()
		}
	}, [panelState, hasLoadedChatRooms, pickDefaultChat])

	// open the panel on the new-topic chat for an empty feed
	useOpenNewTopicChatOnEmptyFeed(session ? pageContext : null, panelState)

	// every chat mention for a chat that the user hasn't opened
	const chatMentions = useAllChatMentions()

	// only show the button if the chat is collapsed
	if (panelState === "collapsed") {
		return (
			<ChatPill
				onIntent={() => {
					void (chatId?.kind === "room" ? loadChatRoomPanel() : loadPrivateChatPanel()).catch(() => undefined)
				}}
				onOpenChat={openPanel}
				chatMentions={chatMentions}
			/>
		)
	}

	// the private chat opens on the Topic Post or the topic this page shows, or on a team if this page or the open
	// chat room names one. its label names what it is about
	const privateChatId = toPrivateChatId(pageContext, chatId, chatTopicPost)
	const openPrivateChat = privateChatId ? () => setChatId(privateChatId) : undefined
	const privateChatSubjectSources = { chatRooms, pageContext, chatTopicPost }
	const privateChatLabel = privateChatId ? toPrivateChatIdLabel(privateChatId, privateChatSubjectSources) : undefined
	// show the new-topic chat in the menu to any signed-in user
	const openNewTopicChat = toOpenNewTopicChat(Boolean(session), chatId)
	const chatRoomChoices = toChatRoomOptions(chatRooms, chatId, pageContext)
	if (chatId?.kind === "private") {
		return (
			<Suspense fallback={<ChatLoadingPanel isEnlarged={panelState === "enlarged"} onPanelState={setChatPanelState} />}>
				<PrivateChatPanel
					key={`${userId}:private:${chatId.topicId ?? chatId.teamId ?? "new-topic"}`}
					page={toPrivateChatPage(chatId, chatTopicPost)}
					chatName={toPrivateChatName(chatId, chatRooms, pageContext)}
					chatLabel={toPrivateChatIdLabel(chatId, privateChatSubjectSources)}
					panelState={panelState}
					onPanelState={setChatPanelState}
					chatRoomOptions={chatRoomChoices}
					onOpenMenu={updateChatRooms}
					onNewTopicChat={openNewTopicChat}
				/>
			</Suspense>
		)
	}
	if (chatId?.kind === "room") {
		const openChatRoom = chatRooms.find(
			(chatRoom) => chatRoom.teamId === chatId.teamId && chatRoom.topicId === chatId.topicId,
		)
		return (
			<Suspense fallback={<ChatLoadingPanel isEnlarged={panelState === "enlarged"} onPanelState={setChatPanelState} />}>
				<ChatRoomPanel
					key={`${userId}:${chatId.topicId ?? "team"}:${chatId.teamId}`}
					topicId={chatId.topicId}
					contextName={openChatRoom?.name ?? pageContext?.name ?? "this team"}
					teamId={chatId.teamId}
					chatRoomMenu={{
						chatRoomOptions: chatRoomChoices,
						onPrivateChat: openPrivateChat,
						privateChatLabel,
						onNewTopicChat: openNewTopicChat,
						onOpenChatRoomMenu: updateChatRooms,
					}}
					panelState={panelState}
					onPanelState={setChatPanelState}
					onOpenChatRoom={updateChatRooms}
					joinButton={
						openChatRoom || !pageContext?.joinTeam ? undefined : (
							<JoinTeamButton
								teamId={pageContext.joinTeam.teamId}
								teamName={pageContext.joinTeam.name}
								hasJoinRequest={pageContext.joinTeam.hasRequestedToJoin}
								isSignedIn={Boolean(session)}
								onChangeRequest={updateChatRooms}
							/>
						)
					}
				/>
			</Suspense>
		)
	}

	// show a user the loading panel while the chat rooms load and nothing is selected
	if (session && !hasLoadedChatRooms) {
		return <ChatLoadingPanel isEnlarged={panelState === "enlarged"} onPanelState={setChatPanelState} />
	}

	// show a visitor the panel that asks for an account
	return <NoConversationPanel panelState={panelState} />
}

// the panel where a visitor has no conversation to open, which asks for an account
function NoConversationPanel({ panelState }: { panelState: ChatPanelState }) {
	const navigate = useNavigate()
	return (
		<ChatCallToActionPanel
			isEnlarged={panelState === "enlarged"}
			onPanelState={setChatPanelState}
			actionLine={VISITOR_CHAT_COPY.actionLine}
			placeholder={VISITOR_CHAT_COPY.placeholder}
		>
			<Button className="shrink-0" onClick={() => navigate(toSignupNavigation("chat"))}>
				Sign up
			</Button>
		</ChatCallToActionPanel>
	)
}
