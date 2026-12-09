// the signed-in user's teams and team invites, read once per account and shared by every page that reads them
import { authClient } from "@carlnotes/client/authClient"
import { fetchSentTeamInvites, fetchTeams } from "@carlnotes/client/teamClient"
import type { TeamsPageResponse } from "@carlnotes/contracts/teams"
import { type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

/**
 * Reads the signed-in user's teams and team invites, unless the read is turned off.
 */
export function useTeams({ isEnabled = true }: { isEnabled?: boolean } = {}): UseQueryResult<TeamsPageResponse> {
	// key the read by the signed-in user, so another account reads its own teams
	const { data: session } = authClient().useSession()
	return useQuery({ queryKey: ["teams", session?.user.id], queryFn: fetchTeams, enabled: isEnabled })
}

export const SENT_TEAM_INVITES_ERROR = "Couldn't load sent invitations."

// An invitation can change from pending to accepted without changing the count.
export function useRefreshSentTeamInvites(): () => void {
	const client = useQueryClient()
	const { data: session } = authClient().useSession()
	const userId = session?.user.id
	return useCallback(() => {
		void client.invalidateQueries({ queryKey: ["sent-team-invites", userId] })
	}, [client, userId])
}

// Use the supplied invitations directly when the count is absent.
export function useSentTeamInvites(
	invites: TeamsPageResponse["sentInvites"],
	sentInviteCount?: number,
): Pick<UseQueryResult<TeamsPageResponse["sentInvites"]>, "data" | "isError"> {
	const { data: session } = authClient().useSession()
	const query = useQuery({
		queryKey: ["sent-team-invites", session?.user.id, sentInviteCount],
		enabled: sentInviteCount !== undefined,
		queryFn: ({ signal }) => fetchSentTeamInvites(signal),
		gcTime: 0,
	})
	return sentInviteCount === undefined ? { data: invites, isError: false } : query
}
