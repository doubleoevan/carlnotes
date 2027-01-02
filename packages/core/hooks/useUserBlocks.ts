import { fetchUserBlocks, sendUserUnblock } from "@carlnotes/client/userBlockClient"
import type { UserBlock } from "@carlnotes/contracts/userBlocks"
import { useCallback, useEffect, useRef, useState } from "react"

// the user's user block list, and the unblock that shortens the list
export type UserBlocksList = {
	userBlocks: UserBlock[]
	isLoading: boolean
	hasMore: boolean
	hasError: boolean
	unblockingUserIds: Set<string>
	loadPage: () => void
	unblock: (blockedUserId: string) => Promise<boolean>
}

/**
 * Loads the signed-in user's blocked users and removes one from the list once the server accepts the unblock.
 */
export function useUserBlocks(): UserBlocksList {
	const [nextCursor, setNextCursor] = useState<string | null>(null)
	const isReading = useRef(false)
	const [userBlocks, setUserBlocks] = useState<UserBlock[]>([])
	const [isLoading, setIsLoading] = useState(true)
	const [hasError, setHasError] = useState(false)
	const [unblockingUserIds, setUnblockingUserIds] = useState<Set<string>>(new Set())
	const unblockingUserIdsRef = useRef(new Set<string>())

	// load the list, and show the retry if the load fails
	const loadUserBlocks = useCallback((cursor?: string): void => {
		if (isReading.current) {
			return
		}
		isReading.current = true
		setIsLoading(true)
		setHasError(false)
		// Append a successful page and retain the preceding pages and cursor on error.
		fetchUserBlocks(cursor)
			.then((page) => {
				setUserBlocks((current) => (cursor ? [...current, ...page.blockedUsers] : page.blockedUsers))
				setNextCursor(page.nextCursor ?? null)
			})
			.catch(() => setHasError(true))
			// Allow a retry only after the request settles.
			.finally(() => {
				isReading.current = false
				setIsLoading(false)
			})
	}, [])

	// one load per mount
	useEffect(() => loadUserBlocks(), [loadUserBlocks])

	// send the unblock, then drop the row once the server accepts. a second press during the send does nothing
	const unblock = useCallback(async (blockedUserId: string): Promise<boolean> => {
		if (unblockingUserIdsRef.current.has(blockedUserId)) {
			return false
		}
		unblockingUserIdsRef.current.add(blockedUserId)
		setUnblockingUserIds(new Set(unblockingUserIdsRef.current))

		// the unblock, and the row's removal
		const isUnblocked = await sendUserUnblock(blockedUserId)
			.then(() => true)
			.catch(() => false)
		if (isUnblocked) {
			setUserBlocks((current) => current.filter((userBlock) => userBlock.id !== blockedUserId))
		}

		// clear the pending press
		unblockingUserIdsRef.current.delete(blockedUserId)
		setUnblockingUserIds(new Set(unblockingUserIdsRef.current))
		return isUnblocked
	}, [])

	// the list and its controls
	return {
		userBlocks,
		isLoading,
		hasError,
		unblockingUserIds,
		hasMore: Boolean(nextCursor),
		loadPage: () => loadUserBlocks(nextCursor ?? undefined),
		unblock,
	}
}
