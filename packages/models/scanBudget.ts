// what one Scan may spend and what it has spent

import { readDollarSetting, toPositiveInteger } from "@carlnotes/server/envSettings"
import { NoObjectGeneratedError } from "ai"
import { CHEAP_COST_PER_MILLION_TOKENS, premiumModelCost, tokenCost } from "./budget"

// the per-Scan spend limit, covering everything that the Scan charges during ingestion, embedding, fetch, and scoring
const SCAN_BUDGET_USD = readDollarSetting("SCAN_BUDGET_USD", 0.5)

// the approximate limit on how many resources one Scan can score, bounding the paid fetch-and-scoring section
export const MAX_SCORED_RESOURCES_PER_SCAN = toPositiveInteger(Bun.env.MAX_SCORED_RESOURCES_PER_SCAN, 30)

/**
 * Records billed structured-output failures before passing the error to its caller.
 */
export function chargeScoringFailure(budget: Budget, stage: "scoringCheap" | "scoringPremium", error: unknown): never {
	if (NoObjectGeneratedError.isInstance(error) && error.usage) {
		charge(
			budget,
			stage,
			stage === "scoringPremium"
				? premiumModelCost(error.usage)
				: tokenCost(error.usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS),
		)
	}
	throw error
}

// the per-stage dollar breakdown recorded on the Scan
export type StageCosts = {
	ingestion: number
	embedding: number
	fetch: number
	scoringCheap: number
	scoringPremium: number
}

// the fetch outcome for one Resource: content reused within the ttl, revalidated by a 304, or freshly fetched
export type FetchOutcome = "reused" | "revalidated" | "fetched"
export type FetchOutcomeCounts = { reusedCount: number; revalidatedCount: number; fetchedCount: number }

// the running budget for an entire Scan. reservedDollars is what the Resources in its paid section have reserved and
// not yet released, which only lives within one attempt. limitExemptDollars is the part of spentDollars that the spend
// limit leaves out: the X reads, which the X ingester's own read limit bounds
export type Budget = {
	spentDollars: number
	limitExemptDollars: number
	reservedDollars: number
	limitDollars: number
	stageCosts: StageCosts
	maxScoredResources: number
	fetchCounts: FetchOutcomeCounts
	// the moment after which no model call in this stage attempt waits to try again, or null for no deadline
	modelCallWaitDeadlineAt: number | null
}

// the budget a heartbeat checkpoints, which includes settled spend only
export type CheckpointBudget = Omit<Budget, "reservedDollars" | "modelCallWaitDeadlineAt">

/**
 * A fresh budget at this Scan's configured limits, with every total at zero.
 */
export function newBudget(): Budget {
	return {
		spentDollars: 0,
		limitExemptDollars: 0,
		reservedDollars: 0,
		limitDollars: SCAN_BUDGET_USD,
		stageCosts: emptyStageCosts(),
		maxScoredResources: MAX_SCORED_RESOURCES_PER_SCAN,
		fetchCounts: emptyFetchCounts(),
		modelCallWaitDeadlineAt: null,
	}
}

/**
 * The budget a retried stage continues from. The counters come from the checkpoint budget that the last attempt heartbeated,
 * and the limits from a fresh budget. Limits are read from the environment, and a checkpointed one would be stale.
 * A checkpoint that is missing or malformed falls back to the budget the stage was passed.
 * Either way the budget starts with no open reservation, since the Resources that held one died with the last attempt.
 */
export function toResumedBudget(checkpointBudget: unknown, passedBudget: Budget): Budget {
	// a stage on its first attempt has no checkpoint, and one that cannot be read is not worth resuming from.
	// a budget passed from before reservations existed has no reserved dollars either
	if (!isBudgetCheckpoint(checkpointBudget)) {
		return {
			...passedBudget,
			limitExemptDollars: passedBudget.limitExemptDollars ?? 0,
			reservedDollars: 0,
			modelCallWaitDeadlineAt: null,
		}
	}

	// the limits come from a fresh budget, not the checkpoint
	const { limitDollars, maxScoredResources } = newBudget()
	return {
		spentDollars: checkpointBudget.spentDollars,
		limitExemptDollars: checkpointBudget.limitExemptDollars ?? 0,
		reservedDollars: 0,
		limitDollars,
		stageCosts: checkpointBudget.stageCosts,
		maxScoredResources,
		fetchCounts: checkpointBudget.fetchCounts,
		modelCallWaitDeadlineAt: null,
	}
}

/**
 * The budget a heartbeat checkpoints: the settled spend and counts, without the dollars that running Resources
 * reserved or the attempt's wait deadline.
 */
export function toCheckpointBudget({
	reservedDollars: _reservedDollars,
	modelCallWaitDeadlineAt: _modelCallWaitDeadlineAt,
	...checkpointBudget
}: Budget): CheckpointBudget {
	return checkpointBudget
}

// whether a checkpoint budget includes every counter a resumed budget reads
function isBudgetCheckpoint(checkpoint: unknown): checkpoint is CheckpointBudget {
	const checkpointBudget = checkpoint as CheckpointBudget | null
	return (
		typeof checkpointBudget?.spentDollars === "number" &&
		hasNumericFields(checkpointBudget.stageCosts, emptyStageCosts()) &&
		hasNumericFields(checkpointBudget.fetchCounts, emptyFetchCounts())
	)
}

// whether the value includes a number for every field that the template names
function hasNumericFields(value: unknown, template: Record<string, number>): boolean {
	const record = value as Record<string, unknown> | null
	return (
		typeof record === "object" &&
		record !== null &&
		Object.keys(template).every((field) => typeof record[field] === "number")
	)
}

/**
 * Add a stage's estimated dollars to both its bucket and the running total.
 */
export function charge(budget: Budget, stage: keyof StageCosts, dollars: number): void {
	budget.stageCosts[stage] += dollars
	budget.spentDollars += dollars
}

/**
 * Add a stage's estimated dollars to its bucket and the running total, and leave them out of the spend limit.
 */
export function chargeLimitExempt(budget: Budget, stage: keyof StageCosts, dollars: number): void {
	charge(budget, stage, dollars)
	budget.limitExemptDollars += dollars
}

// the spent dollars that the spend limit counts
function toLimitedSpentDollars(budget: Budget): number {
	return budget.spentDollars - budget.limitExemptDollars
}

/**
 * Whether paid tasks may still run because the Scan is under its spend limit and the user has not stopped it.
 */
export function canSpend(budget: Budget, stopSignal?: AbortSignal): boolean {
	return !stopSignal?.aborted && toLimitedSpentDollars(budget) < budget.limitDollars
}

/**
 * Whether a Resource may still be scored because the Scan is under both its dollar and scored-resource limits,
 * the review attempt has not reached its model call wait deadline, and the user has not stopped it. A stop or a
 * passed deadline is treated the same as a limit reached, so the Resources left over are deferred instead of thrown away.
 */
export function canScoreResource(budget: Budget, stopSignal?: AbortSignal): boolean {
	// a stopped Scan, or a review attempt past its wait deadline, starts no new Resource
	const isPastWaitDeadline = budget.modelCallWaitDeadlineAt !== null && Date.now() >= budget.modelCallWaitDeadlineAt
	if (stopSignal?.aborted || isPastWaitDeadline) {
		return false
	}
	return toLimitedSpentDollars(budget) < budget.limitDollars && scoredResourcesCount(budget) < budget.maxScoredResources
}

/**
 * Reserves a paid task's largest cost inside the Scan's budget and returns true while the spent and reserved dollars
 * are below the Scan's limit, even if the task's largest cost would take the Scan past it, and returns false otherwise.
 * Parallel tasks each reserve before they start, so together they pass the limit by at most one task's largest cost.
 */
export function reserveScanSpend(budget: Budget, maxDollars: number): boolean {
	if (toLimitedSpentDollars(budget) + budget.reservedDollars >= budget.limitDollars) {
		return false
	}
	budget.reservedDollars += maxDollars
	return true
}

/**
 * Releases a paid task's reservation once the task ends. What the task spent was already charged to its stage as it
 * ran.
 */
export function releaseScanSpend(scanBudget: Budget, reservedDollars: number): void {
	// clear floating point residue when concurrent reservations finish
	const remainingReservedDollars = scanBudget.reservedDollars - reservedDollars
	scanBudget.reservedDollars = remainingReservedDollars < Number.EPSILON ? 0 : remainingReservedDollars
}

/**
 * Counts the Resources the Scan has scored so far.
 */
export function scoredResourcesCount(scanBudget: Budget): number {
	return (
		scanBudget.fetchCounts.reusedCount + scanBudget.fetchCounts.revalidatedCount + scanBudget.fetchCounts.fetchedCount
	)
}

/**
 * The count field that a fetch outcome increments
 */
export function toFetchCountField(fetchOutcome: FetchOutcome): keyof FetchOutcomeCounts {
	// each outcome has exactly one count, so a new outcome fails to compile until its count exists
	const countKeys: Record<FetchOutcome, keyof FetchOutcomeCounts> = {
		reused: "reusedCount",
		revalidated: "revalidatedCount",
		fetched: "fetchedCount",
	}
	return countKeys[fetchOutcome]
}

// a per-stage breakdown starting at zero, which each stage adds its own spend to
function emptyStageCosts(): StageCosts {
	return { ingestion: 0, embedding: 0, fetch: 0, scoringCheap: 0, scoringPremium: 0 }
}

// fetch counts starting at zero, which each fetch adds its own outcome to
function emptyFetchCounts(): FetchOutcomeCounts {
	return { reusedCount: 0, revalidatedCount: 0, fetchedCount: 0 }
}
