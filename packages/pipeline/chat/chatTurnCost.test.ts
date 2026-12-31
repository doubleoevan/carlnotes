import { expect, test } from "bun:test"
import { maxChatTurnDollars } from "./chatTurnCost"

test("reserve all eight replies, their accumulated inputs, two embeddings for searches and eight web fees", () => {
	// price the first input and output independently of the reservation helper
	const baseInputTokens = (28000 + 8 * 2000 + 20000 + 100) / 4
	const replyOutputTokens = 3000
	const callCost = (input: number, output: number) => (input * 3 + output * 15) / 1_000_000
	const webSearchDollars = 8 * 0.007
	const embeddingDollars = ((600 + 2 * 1224) * 0.1) / 1_000_000

	// allow both searches and the full web results to return in the first step
	const chatTurnCostOptions = { messageChars: 100, shouldReadTopicMemories: true }
	const reservedDollars = maxChatTurnDollars({ ...chatTurnCostOptions, canCheckAgreement: false })
	let incurredDollars = webSearchDollars + embeddingDollars

	// check the hold at every step, including an interrupted reply
	for (let replyStepNumber = 0; replyStepNumber < 8; replyStepNumber++) {
		const previousOutputTokens = replyStepNumber * replyOutputTokens
		const toolResultTokens = replyStepNumber === 0 ? 0 : 1000 + 8192
		const replyInputTokens = baseInputTokens + 3000 + 1000 + previousOutputTokens + toolResultTokens
		incurredDollars += callCost(replyInputTokens, replyOutputTokens)
		expect(incurredDollars).toBeLessThanOrEqual(reservedDollars + 1e-12)
	}
	expect(reservedDollars).toBeCloseTo(incurredDollars, 10)

	// cover agreement separately and keep the existing allowance when the caller cannot rule it out
	const agreementDollars = callCost(baseInputTokens, replyOutputTokens)
	expect(maxChatTurnDollars(chatTurnCostOptions)).toBeCloseTo(reservedDollars + agreementDollars, 10)
	expect(maxChatTurnDollars({ ...chatTurnCostOptions, canCheckAgreement: true })).toEqual(
		maxChatTurnDollars(chatTurnCostOptions),
	)
	// Retain the agreement allowance and price each New Topic step at its own rate.
	const newTopicDollars = (baseInputTokens * 2 + replyOutputTokens * 10) / 1_000_000
	expect(maxChatTurnDollars({ messageChars: 100, writer: "newTopicChat", canCheckAgreement: false })).toBeCloseTo(
		8 * newTopicDollars + agreementDollars + webSearchDollars,
		10,
	)
	expect(maxChatTurnDollars({ messageChars: 100 })).toBeCloseTo(9 * agreementDollars + webSearchDollars, 10)
})
