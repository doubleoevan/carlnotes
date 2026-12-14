// the Budget crosses a Temporal activity boundary between the topic Scan's stages
import { describe, expect, test } from "bun:test"
import {
	aliasModelCost,
	type Budget,
	canScoreResource,
	canSpend,
	charge,
	inspectModelCost,
	maxChatCallDollars,
	newBudget,
	premiumModelCost,
	releaseScanSpend,
	reserveScanSpend,
	speechCost,
	toCheckpointBudget,
	toResumedBudget,
	toSecurityChatSpend,
	transcriptionCost,
} from "./budget"
import { ASTRA_PRICES, FABLE_PRICES } from "./modelPriceTestFixtures"

test("premium scoring prices input and output at the configured model rates", () => {
	expect(premiumModelCost({ inputTokens: 7500, outputTokens: 8192 })).toBeCloseTo(0.0465448, 7)
	expect(premiumModelCost({ inputTokens: 30_000, outputTokens: 8192 })).toBeGreaterThan(0.046544)
	expect(premiumModelCost({ totalTokens: 15692 })).toBeCloseTo(0.0690448, 7)
})

// what Temporal does to a value that crosses an activity boundary
function acrossActivityBoundary(budget: Budget): Budget {
	return JSON.parse(JSON.stringify(budget))
}

describe("a Budget crossing between stages", () => {
	test("includes its total and its per-stage breakdown intact", () => {
		// the first stage spends against two buckets, the way ingestion and embedding charges before review runs
		const ingestBudget = newBudget()
		charge(ingestBudget, "ingestion", 0.02)
		charge(ingestBudget, "embedding", 0.03)

		const reviewBudget = acrossActivityBoundary(ingestBudget)
		expect(reviewBudget.spentDollars).toBeCloseTo(0.05, 10)
		expect(reviewBudget.stageCosts.ingestion).toBeCloseTo(0.02, 10)
		expect(reviewBudget.stageCosts.embedding).toBeCloseTo(0.03, 10)
	})

	test("keeps the limit it was created with, so the later stage measures against the same limit", () => {
		// the limits are read from the environment when the Budget is made, which a workflow may not do
		const revivedBudget = acrossActivityBoundary(newBudget())
		expect(revivedBudget.limitDollars).toBe(newBudget().limitDollars)
		expect(revivedBudget.maxScoredResources).toBe(newBudget().maxScoredResources)
	})

	test("a stage starting from a spent-out Budget respects the limit already reached", () => {
		// the first stage spends the whole limit, so the second stage must not pay for anything more
		const spentOutBudget = newBudget()
		charge(spentOutBudget, "fetch", spentOutBudget.limitDollars)

		const nextStageBudget = acrossActivityBoundary(spentOutBudget)
		expect(canSpend(nextStageBudget)).toBe(false)
		expect(canScoreResource(nextStageBudget)).toBe(false)
	})

	test("a stage starting from a partly spent Budget may still buy", () => {
		// half the limit is still under it, so the review picks up where ingest left off instead of being limited out
		const partlySpentBudget = newBudget()
		charge(partlySpentBudget, "fetch", partlySpentBudget.limitDollars / 2)

		const nextStageBudget = acrossActivityBoundary(partlySpentBudget)
		expect(canSpend(nextStageBudget)).toBe(true)
		expect(canScoreResource(nextStageBudget)).toBe(true)
	})

	test("includes the scored-resource count, so the paid scoring section's limit is not reset by the boundary", () => {
		// review counts every Resource it scored on the Budget, and a retry that lost those counts would rebuy them
		const scoredBudget = newBudget()
		scoredBudget.fetchCounts.fetchedCount = scoredBudget.maxScoredResources

		const nextStageBudget = acrossActivityBoundary(scoredBudget)
		expect(nextStageBudget.fetchCounts.fetchedCount).toBe(scoredBudget.maxScoredResources)
		expect(canScoreResource(nextStageBudget)).toBe(false)
	})
})

describe("a Budget resumed from a heartbeat checkpoint", () => {
	test("continues the counters the last attempt had reached", () => {
		// the attempt that died had spent against two buckets and scored some Resources
		const checkpoint = newBudget()
		charge(checkpoint, "fetch", 0.04)
		charge(checkpoint, "scoringPremium", 0.06)
		checkpoint.fetchCounts.fetchedCount = 7

		const resumedBudget = toResumedBudget(acrossActivityBoundary(checkpoint), newBudget())
		expect(resumedBudget.spentDollars).toBeCloseTo(0.1, 10)
		expect(resumedBudget.stageCosts.fetch).toBeCloseTo(0.04, 10)
		expect(resumedBudget.fetchCounts.fetchedCount).toBe(7)
	})

	test("takes its limits from a fresh Budget, so a resumed Scan cannot regain an allowance it already spent", () => {
		// a checkpoint with its own limits would let a Scan that scored to the limit buy the whole allowance again
		const checkpoint = newBudget()
		checkpoint.fetchCounts.fetchedCount = checkpoint.maxScoredResources
		const staleLimits = { ...checkpoint, limitDollars: 999, maxScoredResources: 999 }

		const resumedBudget = toResumedBudget(staleLimits, newBudget())
		expect(resumedBudget.limitDollars).toBe(newBudget().limitDollars)
		expect(resumedBudget.maxScoredResources).toBe(newBudget().maxScoredResources)
		expect(canScoreResource(resumedBudget)).toBe(false)
	})

	test("falls back to the passed Budget when there is no checkpoint to read", () => {
		// a stage on its first attempt, and a stage called directly with no activity context, both land here
		const passedBudget = newBudget()
		charge(passedBudget, "ingestion", 0.01)

		expect(toResumedBudget(undefined, passedBudget)).toEqual(passedBudget)
		expect(toResumedBudget(null, passedBudget)).toEqual(passedBudget)
	})

	test("falls back to the passed Budget when the checkpoint is not one", () => {
		// a truncated or foreign detail would otherwise resume from partial counters and undercount the spend
		const passedBudget = newBudget()
		charge(passedBudget, "ingestion", 0.01)

		expect(toResumedBudget({ spentDollars: 5 }, passedBudget)).toEqual(passedBudget)
		expect(toResumedBudget({ ...newBudget(), stageCosts: { fetch: 1 } }, passedBudget)).toEqual(passedBudget)
		expect(toResumedBudget("checkpoint", passedBudget)).toEqual(passedBudget)
	})
})

describe("a Budget's reservations", () => {
	test("admit a paid task while the spent and reserved dollars are below the limit, whatever its cost", () => {
		// a dime of a half-dollar limit is spent, so two tasks reserving thirty cents each start, and the third does not
		const budget = { ...newBudget(), limitDollars: 0.5 }
		charge(budget, "fetch", 0.1)
		expect(reserveScanSpend(budget, 0.3)).toBe(true)
		expect(reserveScanSpend(budget, 0.3)).toBe(true)
		expect(reserveScanSpend(budget, 0.3)).toBe(false)

		// what they hold passes the limit by less than one task's largest cost
		expect(budget.spentDollars + budget.reservedDollars - budget.limitDollars).toBeLessThan(0.3)

		// a task that ends at a cent charges that and releases its reservation, so the next task starts
		charge(budget, "scoringCheap", 0.01)
		releaseScanSpend(budget, 0.3)
		expect(budget.reservedDollars).toBeCloseTo(0.3, 10)
		expect(reserveScanSpend(budget, 0.3)).toBe(true)
	})

	test("are never checkpointed with the wait deadline, so a resumed budget includes settled spend and holds neither", () => {
		// an attempt dies while four Resources hold reservations beside the spend it settled
		const dyingBudget = newBudget()
		charge(dyingBudget, "fetch", 0.04)
		for (let i = 0; i < 4; i++) {
			reserveScanSpend(dyingBudget, 0.05)
		}

		// the heartbeat sends the settled spend alone, and the next attempt resumes from it with nothing reserved
		const checkpoint = acrossActivityBoundary(toCheckpointBudget(dyingBudget) as Budget)
		expect(checkpoint).not.toHaveProperty("reservedDollars")
		const resumedBudget = toResumedBudget(checkpoint, newBudget())
		expect(resumedBudget.spentDollars).toBeCloseTo(0.04, 10)
		expect(resumedBudget.reservedDollars).toBe(0)

		// a wait deadline is never checkpointed, and a resumed budget starts with none
		const deadlineBudget = { ...newBudget(), modelCallWaitDeadlineAt: Date.now() + 60_000 }
		const deadlineCheckpoint = acrossActivityBoundary(toCheckpointBudget(deadlineBudget) as Budget)
		expect(deadlineCheckpoint).not.toHaveProperty("modelCallWaitDeadlineAt")
		expect(toResumedBudget(deadlineCheckpoint, newBudget()).modelCallWaitDeadlineAt).toBeNull()
		expect(toResumedBudget(undefined, deadlineBudget).modelCallWaitDeadlineAt).toBeNull()

		// a passed budget from before reservations existed resumes with nothing reserved too
		const { reservedDollars: _reservedDollars, ...passedBudgetWithoutReservations } = newBudget()
		expect(toResumedBudget(undefined, passedBudgetWithoutReservations as Budget).reservedDollars).toBe(0)
	})
})

describe("charge", () => {
	test("mutates the Budget it is given, and parallel scoring tasks charge the same budget", () => {
		// the paid section charges from tasks running under REVIEW_CONCURRENCY
		const budget = newBudget()
		const tasks = [0.01, 0.02, 0.03]
		for (const dollars of tasks) {
			charge(budget, "scoringCheap", dollars)
		}
		// every charge landed, not just the last one
		expect(budget.spentDollars).toBeCloseTo(0.06, 10)
		expect(budget.stageCosts.scoringCheap).toBeCloseTo(0.06, 10)
	})
})

describe("a Scan the user stopped", () => {
	test("scores no further Resources, however much budget is left", () => {
		// the stop reads as another limit reached, so the Resources still queued are deferred instead of scored
		const budget = newBudget()
		const stopSignal = AbortSignal.abort()

		expect(canScoreResource(budget)).toBe(true)
		expect(canScoreResource(budget, stopSignal)).toBe(false)
	})

	test("buys nothing else at all, so no embedding or recap is paid for after it", () => {
		// every paid step outside scoring reads canSpend, and a stop has to close those too
		const budget = newBudget()
		const stopSignal = AbortSignal.abort()

		expect(canSpend(budget)).toBe(true)
		expect(canSpend(budget, stopSignal)).toBe(false)
	})

	test("keeps scoring until the stop signal is received", () => {
		// a Scan nobody stopped has a signal that has not aborted, which changes nothing about the gate
		const budget = newBudget()
		const stopController = new AbortController()

		expect(canScoreResource(budget, stopController.signal)).toBe(true)
		stopController.abort()
		expect(canScoreResource(budget, stopController.signal)).toBe(false)
	})
})

test("a review attempt past its model call wait deadline starts no new Resource", () => {
	// a deadline still ahead leaves scoring open, and one already passed defers the rest
	const openBudget: Budget = { ...newBudget(), modelCallWaitDeadlineAt: Date.now() + 60_000 }
	const passedBudget: Budget = { ...newBudget(), modelCallWaitDeadlineAt: Date.now() - 1 }

	expect(canScoreResource(openBudget)).toBe(true)
	expect(canScoreResource(passedBudget)).toBe(false)
})

describe("a speech call's cost", () => {
	// a million text input tokens and a million audio output tokens, to read the rates off the result
	const speechUsage = { inputTokens: 1_000_000, audioTokens: 1_000_000 }

	test("uses the 2026 rates through the end of 2026, and flex halves the text input alone", () => {
		// price a call from the last second of 2026 on each tier
		const recordedAt = new Date("2026-12-31T23:59:59Z")
		expect(speechCost({ speechTier: "standard", ...speechUsage, recordedAt })).toBeCloseTo(9.5)
		expect(speechCost({ speechTier: "flex", ...speechUsage, recordedAt })).toBeCloseTo(9.25)
	})

	test("doubles both tiers from January 1, 2027 UTC", () => {
		// price a call from the first second of 2027 on each tier
		const recordedAt = new Date("2027-01-01T00:00:00Z")
		expect(speechCost({ speechTier: "standard", ...speechUsage, recordedAt })).toBeCloseTo(19)
		expect(speechCost({ speechTier: "flex", ...speechUsage, recordedAt })).toBeCloseTo(18.5)
	})
})

describe("a transcription call's cost", () => {
	test("prices the audio input at $2 a million tokens and the transcript output at $12", () => {
		// a million audio input tokens and a million transcript output tokens, to read the rates off the result
		expect(transcriptionCost({ inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(14)

		// a minute of speech at about 32 tokens a second and a sentence of about 20 tokens cost under a cent
		expect(transcriptionCost({ inputTokens: 1_920, outputTokens: 20 })).toBeCloseTo(0.00408)
	})
})

describe("an inspection alias's Anthropic call", () => {
	test("prices a cache read and a cache write apart from the uncached input, at the alias's prices", () => {
		// a million tokens of each kind at $8 input, $0.20 cache read, $10 cache write, and $40 output
		const usage = {
			input_tokens: 1_000_000,
			cache_read_input_tokens: 1_000_000,
			cache_creation_input_tokens: 1_000_000,
			output_tokens: 1_000_000,
		}
		expect(inspectModelCost(usage, FABLE_PRICES)).toBeCloseTo(58.2, 6)
		expect(
			inspectModelCost({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000 }, FABLE_PRICES),
		).toBeCloseTo(0.2, 6)
		expect(
			inspectModelCost({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 }, FABLE_PRICES),
		).toBeCloseTo(10, 6)

		// the same usage on an alias moved to Claude Opus 5.5 is priced at that model's rates
		const opusPrices = { ...FABLE_PRICES, inputCostPerToken: 0.000004, cacheCreationInputTokenCost: 0.000005 }
		expect(inspectModelCost(usage, { ...opusPrices, outputCostPerToken: 0.00002 })).toBeCloseTo(29.2, 6)
	})

	test("prices each sampling pass of a call that compacted, the compaction among them", () => {
		// the compaction pass and the message pass are both charged, whatever the top-level fields say
		const usage = {
			input_tokens: 10,
			output_tokens: 10,
			iterations: [
				{ input_tokens: 0, cache_read_input_tokens: 300_000, output_tokens: 5_000 },
				{ input_tokens: 20_000, cache_creation_input_tokens: 20_000, output_tokens: 1_000 },
			],
		}
		expect(inspectModelCost(usage, FABLE_PRICES)).toBeCloseTo(0.06 + 0.2 + 0.16 + 0.2 + 0.04, 6)
	})
})

describe("an OpenAI inspection alias's call past 272K prompt tokens", () => {
	test("prices every token at the long-context prices", () => {
		// 300,000 prompt tokens: 20,000 uncached and 280,000 cache reads, $0.664 where short prices would charge $0.352
		const usage = { input_tokens: 20_000, cache_read_input_tokens: 280_000, output_tokens: 2_000 }
		expect(inspectModelCost(usage, ASTRA_PRICES)).toBeCloseTo(0.32 + 0.224 + 0.12, 6)

		// the same call through the AI SDK's usage
		const aiSdkUsage = {
			inputTokens: 300_000,
			inputTokenDetails: { noCacheTokens: 20_000, cacheReadTokens: 280_000, cacheWriteTokens: 0 },
			outputTokens: 2_000,
			outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
			totalTokens: 302_000,
		}
		expect(aliasModelCost(aiSdkUsage, ASTRA_PRICES)).toBeCloseTo(0.664, 6)
	})

	test("keeps the short-context prices at 272,000 prompt tokens, and a Claude alias's one set at any size", () => {
		// 272,000 prompt tokens are short context
		const usage = { input_tokens: 2_000, cache_read_input_tokens: 270_000, output_tokens: 1_000 }
		expect(inspectModelCost(usage, ASTRA_PRICES)).toBeCloseTo(0.016 + 0.108 + 0.04, 6)

		// Claude Fable 5.2 lists no long-context prices, so 900,000 prompt tokens pay its one set
		const longUsage = { input_tokens: 900_000, output_tokens: 0 }
		expect(inspectModelCost(longUsage, FABLE_PRICES)).toBeCloseTo(7.2, 6)
	})
})

describe("an alias's AI SDK call", () => {
	test("prices its uncached input, cache reads, cache writes, and output at the alias's prices", () => {
		// Claude Sonnet 5.5 at $2 input, $0.10 cache read, $2.50 cache write, and $10 output a million tokens
		const sonnetPrices = {
			inputCostPerToken: 0.000002,
			cacheReadInputTokenCost: 0.0000001,
			cacheCreationInputTokenCost: 0.0000025,
			outputCostPerToken: 0.00001,
		}
		const usage = {
			inputTokens: 3_000_000,
			inputTokenDetails: { noCacheTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 },
			outputTokens: 1_000_000,
			outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
			totalTokens: 4_000_000,
		}
		expect(aliasModelCost(usage, sonnetPrices)).toBeCloseTo(2 + 0.1 + 2.5 + 10, 6)

		// a usage with no breakdown prices all its input as uncached
		const plainUsage = {
			...usage,
			inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
		}
		expect(aliasModelCost(plainUsage, sonnetPrices)).toBeCloseTo(6 + 10, 6)
	})
})

describe("a chat call", () => {
	// Claude Opus 5.5 at $4 input, $0.20 cache read, $5 cache write, and $20 output a million tokens
	const securityChatPrices = {
		inputCostPerToken: 0.000004,
		cacheReadInputTokenCost: 0.0000002,
		cacheCreationInputTokenCost: 0.000005,
		outputCostPerToken: 0.00002,
	}

	test("reserves its tokens at the chat rate, or on a Security Topic at the Security chat alias's prices", () => {
		// a million tokens in and out at the $4 chat rate
		expect(maxChatCallDollars({ inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(8, 6)

		// the same tokens with each input token at the cache write price, the higher input price
		expect(maxChatCallDollars({ inputTokens: 1_000_000, outputTokens: 1_000_000, securityChatPrices })).toBeCloseTo(
			5 + 20,
			6,
		)
	})

	test("spends its tokens at the Security chat alias's prices, or nothing apart from the chat rate", () => {
		// one Security call of two million cached reads and a million of output
		const usage = {
			inputTokens: 2_000_000,
			inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 2_000_000, cacheWriteTokens: 0 },
			outputTokens: 1_000_000,
			outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
			totalTokens: 3_000_000,
		}
		const securityChatSpend = toSecurityChatSpend(usage, securityChatPrices)
		expect(securityChatSpend?.totalTokens).toBe(3_000_000)
		expect(securityChatSpend?.costDollars).toBeCloseTo(0.4 + 20, 6)

		// a call with no Security chat prices has no Security spend
		expect(toSecurityChatSpend(usage, null)).toBeUndefined()
	})
})
