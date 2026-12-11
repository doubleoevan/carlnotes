// the dashboard's tips, shown in a new order on each visit
export const DASHBOARD_TIPS = [
	"Open any invoice to see its lines.",
	"Search your orders by any word in their title.",
	"Paste a link into an order note to see its preview.",
	"Upload a square image for your avatar.",
]

// the tips in a random order, by a Fisher-Yates shuffle
export function shuffleTips(tips: readonly string[]): string[] {
	const shuffledTips = [...tips]
	for (let i = shuffledTips.length - 1; i > 0; i -= 1) {
		const j = Math.floor(Math.random() * (i + 1))
		;[shuffledTips[i], shuffledTips[j]] = [shuffledTips[j], shuffledTips[i]]
	}
	return shuffledTips
}
