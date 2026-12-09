// Submit Home moves in order, preserving the single-item route.
import { apiClient } from "@carlnotes/client/apiClient"
import { type FeaturedOrderMove, type RankedNoun, sendRankMoves } from "@carlnotes/core/lib/rankDialog"

/**
 * Sends a rank dialog's moves in the order the person arranged them. A rejected move stops the send and
 * throws.
 */
export async function sendFeaturedOrderMoves(
	featuredOrderMoves: FeaturedOrderMove[],
	sendFeaturedOrder: (id: string, position: number) => Promise<unknown>,
	section: RankedNoun,
): Promise<void> {
	await sendRankMoves(featuredOrderMoves, sendFeaturedOrder, async (moves) => {
		const response = await apiClient().api["home-order"].$patch({ json: { section, moves } })
		if (!response.ok) {
			throw new Error(`home order update failed: ${response.status}`)
		}
	})
}
