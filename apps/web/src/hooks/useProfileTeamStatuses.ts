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
	const profileTeamStatuses =
		teamStatusRead && teamStatusRead.sessionUserId === sessionUserId && teamStatusRead.profileId === userId
			? teamStatusRead.rows
			: null
	const statusRequest = useRef(0)
	const handleLoadProfileTeamStatuses = useCallback((): void => {
		const version = ++statusRequest.current
		if (!sessionUserId) {
			setTeamStatusRead(null)
			return
		}
		void fetchProfileTeamStatuses(userId)
			.catch(() => [])
			.then((rows) => {
				if (version === statusRequest.current) {
					setTeamStatusRead({ sessionUserId, profileId: userId, rows })
				}
			})
	}, [sessionUserId, userId])
	useEffect(() => {
		handleLoadProfileTeamStatuses()
		return () => {
			statusRequest.current++
		}
	}, [handleLoadProfileTeamStatuses])

	return { profileTeamStatuses, handleLoadProfileTeamStatuses }
}
