// Keep the existing Memory threshold, including installations with an explicit override.
export const MEMORY_SCORE_THRESHOLD = Number(Bun.env.REVIEW_PROMOTION_THRESHOLD ?? "0.6")

/** Recognize a strong Finding for Topic Memories and the historical eval. */
export function meetsMemoryScore(score: number): boolean {
	return score >= MEMORY_SCORE_THRESHOLD
}

/**
 * Returns the score limited to the 0 to 1 range.
 */
export function clampScore(score: number): number {
	return Math.max(0, Math.min(1, score))
}
