import { fetchTeamPage } from "@carlnotes/client/teamClient"
import { isLeaderRole } from "@carlnotes/contracts/enums"
import type { TeamPageResponse } from "@carlnotes/contracts/teams"
import { useEffect, useMemo, useState } from "react"
import { toCurrentChatGuard } from "../stores/chatConversationStore"

/**
 * Loads the active members this reader can see, the count of hidden members, and the usernames this reader can mention.
 */
export function useChatRoomMembers(
	teamId: string,
	userId: string | undefined,
	loadedTeam?: TeamPageResponse,
): {
	chatRoomMembers: TeamPageResponse["members"]
	hiddenMemberCount: number
	mentionableUsernames: string[]
	isTeamLeader: boolean
} {
	// reuse the loaded Team when it matches this chat room
	const matchingTeam = loadedTeam?.teamId === teamId ? loadedTeam : undefined
	const [team, setTeam] = useState<TeamPageResponse | null>(matchingTeam ?? null)
	useEffect(() => {
		if (matchingTeam) {
			setTeam(matchingTeam)
			return
		}
		// load members for the selected account and Team
		let isStale = false
		const isCurrentChat = toCurrentChatGuard()
		setTeam(null)
		// fetch the team for this chat
		fetchTeamPage(teamId)
			.then((teamPage) => {
				if (isStale || !isCurrentChat()) {
					return
				}
				// show only a visible team
				setTeam(teamPage.status === "visible" ? teamPage.team : null)
			})
			.catch(() => {
				// clear a failed lookup for the current chat
				if (!isStale && isCurrentChat()) {
					setTeam(null)
				}
			})
		// retire this request on cleanup
		return () => {
			isStale = true
		}
	}, [teamId, matchingTeam])
	// include the reader in the chat room's member list, but leave them out of their own mention suggestions
	const currentTeam = team?.teamId === teamId ? team : null
	return useMemo(() => {
		// a streamed reply can render the room many times between membership changes
		const chatRoomMembers = currentTeam?.members.filter((member) => member.isActive) ?? []
		const mentionableUsernames = chatRoomMembers
			.filter((member) => member.userId !== userId)
			.map((member) => member.username)
			.sort()
		return {
			chatRoomMembers,
			hiddenMemberCount: currentTeam?.hiddenMemberCount ?? 0,
			mentionableUsernames,
			isTeamLeader: isLeaderRole(currentTeam?.role),
		}
	}, [currentTeam, userId])
}
