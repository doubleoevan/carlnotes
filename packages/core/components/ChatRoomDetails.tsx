import type { ChatRoom } from "@carlnotes/contracts/chat"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ComponentType, ReactNode } from "react"

export type ChatRoomDetailsElements = {
	TeamName: ComponentType<{ name: string }>
	Members: ComponentType<{ children: ReactNode }>
	Member: ComponentType<ChatRoom["chatRoomMembers"][number]>
	Count: ComponentType<{ text: string }>
}

/**
 * Show the room's page link, Team name and the visible members the server provided.
 */
export function ChatRoomDetails({
	children,
	name,
	teamName,
	chatRoomMembers,
	additionalMemberCount = 0,
	hiddenMemberCount = 0,
	elements: { TeamName, Members, Member, Count },
}: Pick<ChatRoom, "name" | "teamName" | "additionalMemberCount"> & {
	children: ReactNode
	chatRoomMembers?: ChatRoom["chatRoomMembers"]
	hiddenMemberCount?: number
	elements: ChatRoomDetailsElements
}) {
	return (
		<>
			{children}
			{teamName !== name && <TeamName name={teamName} />}
			{chatRoomMembers && chatRoomMembers.length > 0 && (
				<Members>
					{chatRoomMembers.map((chatRoomMember) => (
						<Member key={chatRoomMember.userId} {...chatRoomMember} />
					))}
				</Members>
			)}
			{additionalMemberCount > 0 && <Count text={toCountLabel(additionalMemberCount, "more member")} />}
			{hiddenMemberCount > 0 && <Count text={toCountLabel(hiddenMemberCount, "hidden member")} />}
		</>
	)
}
