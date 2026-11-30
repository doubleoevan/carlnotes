import { useState } from "react"

let pendingHomeSession = 0

// Bind an initial cookie read to its first resolved user. A later switch, including a stale cookie, retires its data.
export function useHomeSessionKey(isSignedIn: boolean, userId: string | null): string {
	const [scope, setScope] = useState(() => ({
		key: isSignedIn ? (userId ?? `pending-${++pendingHomeSession}`) : "visitor",
		userId,
	}))
	if (!isSignedIn) {
		if (scope.key !== "visitor") {
			setScope({ key: "visitor", userId: null })
		}
		return "visitor"
	}
	if (scope.key === "visitor" || (scope.userId && scope.userId !== userId)) {
		const key = userId ?? `pending-${++pendingHomeSession}`
		setScope({ key, userId })
		return key
	}
	if (userId && !scope.userId) {
		setScope({ ...scope, userId })
	}
	return scope.key
}
