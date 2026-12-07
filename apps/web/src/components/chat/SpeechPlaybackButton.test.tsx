// render tests for speech playback in the private chat and the chat room
import { expect, test } from "bun:test"
import { TEST_TOPIC_VOICE_CHAT_PAGE } from "@carlnotes/client/voiceClientTestFixtures"
import type { ChatRoomMessage } from "@carlnotes/contracts/chat"
import { toSpeechPlaybackButtonLabel } from "@carlnotes/core/hooks/useSpeechPlaybackButton"
import { ChatRoomMessages } from "./ChatRoomMessages"
import { renderTestChatMessages } from "./chatMessagesTestFixtures"
import { toTestChatRoomMessage, toTestChatRoomState, toTestChatTurn } from "./chatRoomTestFixtures"
import { renderWithRouter } from "./renderWithRouter"

test("speech controls distinguish chat messages, Topic scan summaries and Topic Finding explanations", () => {
	// Only the accessible names include the title.
	const topicScanNote = { kind: "topicScanNote", topicNoteTitle: "Coffee" } as const
	const topicFindingNote = { kind: "topicFindingNote", topicNoteTitle: "Cold brew" } as const
	for (const [state, action] of [
		["idle", "Play"],
		["loading", "Pause"],
		["playing", "Pause"],
		["paused", "Resume"],
		["replay", "Replay"],
	] as const) {
		// Each playback action keeps its subject across state changes.
		expect(toSpeechPlaybackButtonLabel(state)).toBe(`${action} message`)
		expect(toSpeechPlaybackButtonLabel(state, topicScanNote, true)).toBe(`${action} summary`)
		expect(toSpeechPlaybackButtonLabel(state, topicScanNote)).toBe(`${action} summary for Coffee`)
		expect(toSpeechPlaybackButtonLabel(state, topicFindingNote, true)).toBe(`${action} explanation`)
		expect(toSpeechPlaybackButtonLabel(state, topicFindingNote)).toBe(`${action} explanation for Cold brew`)
	}
})

// the play button's accessible name
const PLAY_BUTTON = 'aria-label="Play message"'

// how many times a name appears in the rendered markup
function toMarkupCount(html: string, accessibleName: string): number {
	return html.split(accessibleName).length - 1
}

// every reply has the play button while voice is on, whether the question was spoken or typed, and no message shows a
// mic icon
test("every reply in the private chat has the play button and no mic icon", async () => {
	const spokenHtml = await renderTestChatMessages([toTestChatTurn()], { voiceChatPage: TEST_TOPIC_VOICE_CHAT_PAGE })
	expect(toMarkupCount(spokenHtml, PLAY_BUTTON)).toBe(1)
	expect(spokenHtml).not.toContain("lucide-mic")

	// with voice off, no reply has one
	const voiceOffHtml = await renderTestChatMessages([toTestChatTurn()])
	expect(voiceOffHtml).not.toContain(PLAY_BUTTON)
})

// the chat room's list as HTML, for member-1 in topic-1's chat room
function renderChatRoomMessages(chatMessages: ChatRoomMessage[], isVoiceChatConfigured: boolean): Promise<string> {
	const chatRoom = toTestChatRoomState({
		chatMessages,
		voiceChatPage: isVoiceChatConfigured ? { kind: "room", topicId: "topic-1", teamId: "team-1" } : null,
	})
	return renderWithRouter(
		<ChatRoomMessages
			chatRoom={chatRoom}
			userId="member-1"
			isEnlarged={false}
			isTeamLeader={false}
			isAdmin={false}
			topicId="topic-1"
			teamId="team-1"
			chatName="topic"
			onReplyChatMessage={() => {}}
		/>,
	)
}

// in a chat room only the host reply has a play button, and a member's message never has one
test("the chat room shows the play button only on the host reply", async () => {
	const chatMessages = [
		toTestChatRoomMessage({ id: 1, content: "@carl what is this", isSpoken: true }),
		toTestChatRoomMessage({
			id: 2,
			authorUserId: null,
			authorUsername: "Carl",
			replyToChatMessageId: 1,
			content: "a latte",
			isSpoken: true,
		}),
	]
	const spokenHtml = await renderChatRoomMessages(chatMessages, true)
	expect(toMarkupCount(spokenHtml, PLAY_BUTTON)).toBe(1)

	// voice off drops it
	const voiceOffHtml = await renderChatRoomMessages(chatMessages, false)
	expect(voiceOffHtml).not.toContain(PLAY_BUTTON)
})
