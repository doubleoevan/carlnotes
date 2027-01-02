import { showClientError } from "@carlnotes/client/apiClient"
import { fetchProfileTeamsPage } from "@carlnotes/client/profileClient"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import { collectTeamSummaries } from "@carlnotes/contracts/teams"
import { useEffect, useState } from "react"
import { REQUEST_FAILED_TEXT } from "../lib/sessionCopy"

/** Render the first page immediately and complete the list for local Team sorts after mount. */
export function useProfileTeams(profile: ProfileResponse): ProfileResponse["teams"] {
	const [loadedTeams, setLoadedTeams] = useState<{ firstPage: ProfileResponse; teams: ProfileResponse["teams"] }>()
	useEffect(() => {
		if (!profile.nextCursor) {
			return
		}

		// Cancel the old reader's remaining requests on a profile or account change.
		const controller = new AbortController()
		const { signal } = controller
		void collectTeamSummaries(profile, (cursor) => fetchProfileTeamsPage(profile.userId, cursor, undefined, signal))
			.then(({ teams }) => {
				// Keep later responses scoped to the first page they extend.
				if (!signal.aborted) {
					setLoadedTeams({ firstPage: profile, teams })
				}
			})
			.catch(() => {
				// Leave the first page available on a failed continuation.
				if (!signal.aborted) {
					showClientError(REQUEST_FAILED_TEXT)
				}
			})
		return () => controller.abort()
	}, [profile])
	return loadedTeams?.firstPage === profile ? loadedTeams.teams : profile.teams
}
