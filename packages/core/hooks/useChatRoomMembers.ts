import { fetchTeamMembersPage, fetchTeamPage } from "@carlnotes/client/teamClient"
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
		// Keep additional reads within this chat and this account.
		const isCurrentChat = toCurrentChatGuard()
		const controller = new AbortController()
		const isCurrent = (): boolean => !controller.signal.aborted && isCurrentChat()
		setTeam(matchingTeam ?? null)
		async function loadChatMembers(): Promise<void> {
			// Keep the team page bounded until someone opens its chat.
			const teamPage = matchingTeam ? { status: "visible" as const, team: matchingTeam } : await fetchTeamPage(teamId)
			if (!isCurrent() || teamPage.status !== "visible") {
				return
			}
			let loadedTeamPage = teamPage.team
			setTeam(loadedTeamPage)
			while (loadedTeamPage.nextMembersCursor) {
				// Retain the member list already loaded if another page fails or access changes.
				const membersCursor = loadedTeamPage.nextMembersCursor
				const nextMembersPage = await fetchTeamMembersPage(teamId, { cursor: membersCursor, signal: controller.signal })
				if (!isCurrent() || nextMembersPage.nextMembersCursor === membersCursor) {
					return
				}
				// Extend the suggestions only for this chat.
				loadedTeamPage = {
					...loadedTeamPage,
					...nextMembersPage,
					members: [...loadedTeamPage.members, ...nextMembersPage.members],
				}
				setTeam(loadedTeamPage)
			}
		}
		// Keep existing suggestions if a later page fails.
		void loadChatMembers().catch(() => {})
		return () => controller.abort()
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
