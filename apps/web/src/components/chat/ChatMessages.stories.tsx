import { FIRST_ITEM_INDEX_START } from "@carlnotes/core/hooks/useChatMessagePages"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { useState } from "react"
import { ChatMessages } from "./ChatMessages"
import { toTestChatTurn } from "./chatRoomTestFixtures"

// Two pages with stable identities and different heights to exercise scroll anchoring.
const turns = Array.from({ length: 200 }, (_, index) =>
	toTestChatTurn({
		spokenAnswerKey: `turn-${index}`,
		question: `Question ${index + 1}`,
		answer:
			index % 2 === 0
				? "Use a finer grind for espresso."
				: "If the shot runs too quickly, try a finer grind. Keep the dose and yield the same while you adjust the grinder.",
	}),
)

function PrivateHistory() {
	const [hasEarlier, setHasEarlier] = useState(true)
	return (
		<div className="mx-auto flex h-[80dvh] max-w-md flex-col bg-card">
			<ChatMessages
				chatName="Espresso"
				author={{ userId: "user-1", username: "ana", avatarVersion: null }}
				voiceChatPage={null}
				isEnlarged
				isStreaming={false}
				chatTurns={hasEarlier ? turns.slice(100) : turns}
				firstChatTurnIndex={hasEarlier ? FIRST_ITEM_INDEX_START : FIRST_ITEM_INDEX_START - 100}
				onLoadEarlier={hasEarlier ? () => setHasEarlier(false) : undefined}
			/>
		</div>
	)
}

export default { title: "Chat/ChatMessages", component: PrivateHistory } satisfies Meta<typeof PrivateHistory>
export const EarlierMessages: StoryObj<typeof PrivateHistory> = {}
