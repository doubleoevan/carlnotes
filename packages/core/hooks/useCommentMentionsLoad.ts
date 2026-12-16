import { useEffect, useRef } from "react"
import { loadCommentMentions } from "../stores/commentMentionStore"

/** The first poll supplies the current page. Later navigation refreshes mentions immediately. */
export function useCommentMentionsLoad(userId: string | null | undefined, pageKey: string): void {
	const previous = useRef<{ userId: string | null | undefined; pageKey: string } | null>(null)
	useEffect(() => {
		// remember the current page and account
		const last = previous.current
		previous.current = { userId, pageKey }
		// reload mentions on navigation within the account
		if (userId && last?.userId === userId && last.pageKey !== pageKey) {
			void loadCommentMentions()
		}
	}, [userId, pageKey])
}
