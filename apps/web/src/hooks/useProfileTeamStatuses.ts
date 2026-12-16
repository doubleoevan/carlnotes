import { fetchProfileTeamStatuses } from "@carlnotes/client/profileClient"
import type { ProfileTeamStatus } from "@carlnotes/contracts/profiles"
import { useCallback, useEffect, useRef, useState } from "react"

/** Keeps a team's name scoped to the signed-in user and profile that were authorized to see it. */
export function useProfileTeamStatuses(
	sessionUserId: string | undefined,
	userId: string,
): { profileTeamStatuses: ProfileTeamStatus[] | null; handleLoadProfileTeamStatuses: () => void } {
	// load the user's teams, each with the profile user's status there
	const [teamStatusRead, setTeamStatusRead] = useState<{
		sessionUserId: string
		profileId: string
		rows: ProfileTeamStatus[]
	} | null>(null)
	// show only rows for the active session and profile
	const profileTeamStatuses =
		teamStatusRead && teamStatusRead.sessionUserId === sessionUserId && teamStatusRead.profileId === userId
			? teamStatusRead.rows
			: null
	// track the latest status request
	const statusRequest = useRef(0)
	const handleLoadProfileTeamStatuses = useCallback((): void => {
		const version = ++statusRequest.current
		// clear stored rows after sign-out
		if (!sessionUserId) {
			setTeamStatusRead(null)
			return
		}
		// fetch the profile's team statuses
		void fetchProfileTeamStatuses(userId)
			.catch(() => [])
			.then((rows) => {
				// discard replies from older requests
				if (version === statusRequest.current) {
					setTeamStatusRead({ sessionUserId, profileId: userId, rows })
				}
			})
	}, [sessionUserId, userId])
	// refresh on identity changes and invalidate pending reads on cleanup
	useEffect(() => {
		handleLoadProfileTeamStatuses()
		return () => {
			statusRequest.current++
		}
	}, [handleLoadProfileTeamStatuses])

	return { profileTeamStatuses, handleLoadProfileTeamStatuses }
}
