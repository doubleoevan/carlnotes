// the signed-in user's teams and team invites, read once per account and shared by every page that reads them
import { authClient } from "@carlnotes/client/authClient"
import { fetchSentTeamInvites, fetchTeams } from "@carlnotes/client/teamClient"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import type { TeamsPageResponse } from "@carlnotes/contracts/teams"
import { type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useState } from "react"
import { useTablePage } from "./useTablePage"

/**
 * Reads the signed-in user's teams and team invites, unless the read is turned off.
 */
export function useTeams({ isEnabled = true }: { isEnabled?: boolean } = {}): UseQueryResult<TeamsPageResponse> {
	// key the read by the signed-in user, so another account reads its own teams
	const { data: session } = authClient().useSession()
	return useQuery({ queryKey: ["teams", session?.user.id], queryFn: fetchTeams, enabled: isEnabled })
}

export const RETRY_SENT_TEAM_INVITES = "Retry loading sent invitations"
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

/**
 * Loads one page of sent team invitations or uses the supplied list when the count is absent.
 */
export function useSentTeamInvites(invites: TeamsPageResponse["sentInvites"], sentInviteCount?: number) {
	const table = useTablePage(undefined, "invited")
	const { data: session } = authClient().useSession()
	// let the server choose the last page when the invitation count changes
	const userId = session?.user.id
	const inviteQuery = table.query
	const query = useQuery({
		queryKey: ["sent-team-invites", userId, sentInviteCount, inviteQuery],
		enabled: sentInviteCount !== undefined,
		queryFn: ({ signal }) => fetchSentTeamInvites(signal, inviteQuery),
		gcTime: 0,
	})
	// keep only the last confirmed page for this account and invitation count
	const [confirmedInvitePage, setConfirmedInvitePage] = useState<{
		userId?: string
		inviteCount: number
		inviteQuery: TableQuery
		rows: typeof invites
	}>()
	// reuse the confirmed page for this account
	const previousInvitePage =
		confirmedInvitePage && confirmedInvitePage.userId === userId && confirmedInvitePage.inviteCount === sentInviteCount
			? confirmedInvitePage
			: undefined
	// detect changes to the invitation rows or query
	if (
		sentInviteCount !== undefined &&
		query.data &&
		(previousInvitePage?.rows !== query.data || previousInvitePage.inviteQuery !== inviteQuery)
	) {
		// remember the matching query and rows
		setConfirmedInvitePage({ userId, inviteCount: sentInviteCount, inviteQuery, rows: query.data })
	} else if (!previousInvitePage && confirmedInvitePage) {
		setConfirmedInvitePage(undefined)
	}
	// handle a missing invite count
	if (sentInviteCount === undefined) {
		return { data: invites, retry: undefined, controls: null }
	}

	// keep the rows, sort and page number together if the next request fails
	const data = query.data ?? previousInvitePage?.rows
	const displayedQuery = query.data ? inviteQuery : previousInvitePage?.inviteQuery
	const firstInvite = data?.[0]
	return {
		data,
		retry: query.isError ? () => void query.refetch() : undefined,
		controls: {
			...table.controls(firstInvite?.rowCount ?? (data?.length === 0 ? 0 : sentInviteCount), displayedQuery),
			acceptedCount: firstInvite?.acceptedCount,
		},
	}
}
