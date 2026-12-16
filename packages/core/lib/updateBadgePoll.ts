import type { BadgesResponse } from "@carlnotes/contracts/badges"
import { startActivePoll } from "./activePoll"

type StartUpdateBadgePollOptions = {
	isActive: () => boolean
	subscribe: (listener: () => void) => () => void
	isCurrentAccount: () => boolean
	// fetch and apply the badge counts
	fetchBadges: () => Promise<BadgesResponse>
	beginBadgesRead: () => (badges: BadgesResponse) => void
	onChatMentionCountChange: () => void
	pollMs?: number
}

/** Reads all badges on one foreground timer. Rooms reload on the first count and whenever that count changes. */
export function startUpdateBadgePoll(options: StartUpdateBadgePollOptions): () => void {
	let isPolling = true
	let previousMentionCount: number | undefined
	const stop = startActivePoll({
		isActive: options.isActive,
		subscribe: options.subscribe,
		toPollMs: () => options.pollMs ?? 45_000,
		isReloadingAtStart: true,
		reload: async () => {
			const apply = options.beginBadgesRead()
			const badges = await options.fetchBadges()
			if (!isPolling || !options.isCurrentAccount()) {
				return
			}

			// Only a changed mention count needs the list of rooms again.
			apply(badges)
			if (badges.chat.count !== previousMentionCount) {
				previousMentionCount = badges.chat.count
				options.onChatMentionCountChange()
			}
		},
	})
	return () => {
		isPolling = false
		stop()
	}
}
