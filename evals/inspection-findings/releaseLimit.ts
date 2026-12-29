// Decide which limit a release run may use and which of its suites fit under that limit.
import { DEFAULT_LIMIT_DOLLARS, readEvalLimitDollars, readEvalSpendRecord } from "./inspectionEvalSpend"
import type { ReleaseSuite } from "./releasePlans"

// the limit that a run starts under. only a resume of a stopped run may use a higher one
export const START_LIMIT_DOLLARS = 100

// the least that the check before a suite leaves for one more hold. a record of cheap calls does not show how much an
// Inspection's call can hold: 64,000 output tokens on the costliest model take $2.56, and the other $2.44 pays for a
// prompt of 244 KB. every fixture's files together are smaller than 50 KB
const MINIMUM_HOLD_ROOM_DOLLARS = 5

// the spend record and the limit that a release run checks before each suite
export type ReleaseSpendLimit = { spendRecordPath: string; limitDollars: number }

// the setting, the checkpoint and the unrun suites that decide which limit a run may use
type ReleaseLimitOptions = {
	limitSetting: string | undefined
	hasCheckpoint: boolean
	// whether the checkpoint names a suite that its run stopped before
	hasStoppedCheckpoint: boolean
	pendingSuites: ReleaseSuite[]
	spendRecordPath: string
}

/**
 * Returns the limit that the owner set for a run, and throws an error if the run may not start under that limit.
 */
export function readReleaseLimitDollars({
	limitSetting,
	hasCheckpoint,
	hasStoppedCheckpoint,
	pendingSuites,
	spendRecordPath,
}: ReleaseLimitOptions): number {
	// Count a checkpoint as stopped if its run stopped before a suite. Count it as stopped too if its next suite no
	// longer fits under the starting limit, or if no suite is left.
	const startLimit = { spendRecordPath, limitDollars: START_LIMIT_DOLLARS }
	const isRunStopped =
		hasStoppedCheckpoint ||
		(hasCheckpoint && findReleaseStop(pendingSuites, startLimit).unrunSuites[0] === pendingSuites[0])
	// Require the owner's own setting. A run with no setting would use the spend record's default limit.
	const limitDollars = limitSetting === undefined ? Number.NaN : readEvalLimitDollars(limitSetting)
	if (limitDollars === START_LIMIT_DOLLARS || (isRunStopped && limitDollars > START_LIMIT_DOLLARS)) {
		return limitDollars
	}
	throw new Error(
		isRunStopped
			? `INSPECTION_EVAL_LIMIT_DOLLARS must be from ${START_LIMIT_DOLLARS} to ${DEFAULT_LIMIT_DOLLARS} to resume a stopped run`
			: `INSPECTION_EVAL_LIMIT_DOLLARS must be ${START_LIMIT_DOLLARS} until a run stops before a suite that does not fit`,
	)
}

/**
 * Prints the suite that a run is expected to stop before, if any, with the suites and the limit that the stop leaves.
 */
export function printExpectedStop(pendingSuites: ReleaseSuite[], spendLimit: ReleaseSpendLimit): void {
	const releaseStop = findReleaseStop(pendingSuites, spendLimit)
	if (releaseStop.unrunSuites.length) {
		console.log("Expected to stop before", releaseStop.unrunSuites[0]?.key)
		printReleaseStop(releaseStop)
	}
}

/**
 * Returns whether a run stops before the first of its unfinished suites because that suite would reach the limit, and
 * prints what the stop leaves unrun. A run with no limit to check never stops here.
 */
export function stopsBeforeSuite(unfinishedSuites: ReleaseSuite[], spendLimit?: ReleaseSpendLimit): boolean {
	const releaseStop = spendLimit && findReleaseStop(unfinishedSuites, spendLimit)
	if (!releaseStop?.unrunSuites.length || releaseStop.unrunSuites[0] !== unfinishedSuites[0]) {
		return false
	}
	// Say that the stop refused nothing and that a stopped run is not a pass.
	console.log("Stopped before", unfinishedSuites[0]?.key, "with nothing refused. A stopped run is not a pass.")
	printReleaseStop(releaseStop)
	return true
}

// the suites that a stop leaves unrun and the lowest limit that would finish them
type ReleaseStop = { unrunSuites: ReleaseSuite[]; finishLimitDollars: number }

// Find the suites from the first one that would reach the limit, and the lowest limit that every suite fits under.
function findReleaseStop(
	unfinishedSuites: ReleaseSuite[],
	{ spendRecordPath, limitDollars }: ReleaseSpendLimit,
): ReleaseStop {
	// Count the total with its pending holds, and leave room for one more hold: the largest that the spend record
	// admitted, or the least room if every hold was smaller.
	const spendRecord = readEvalSpendRecord(spendRecordPath)
	const holdRoomMicrodollars = Math.max(spendRecord.largestHoldMicrodollars, MINIMUM_HOLD_ROOM_DOLLARS * 1_000_000)
	let neededMicrodollars = spendRecord.microdollars + holdRoomMicrodollars
	let unrunSuites: ReleaseSuite[] = []
	// Add each estimate in run order, as if every earlier suite costs its estimate.
	for (const [suiteIndex, releaseSuite] of unfinishedSuites.entries()) {
		neededMicrodollars += Math.round(releaseSuite.estimate * 1_000_000)
		if (!unrunSuites.length && neededMicrodollars >= limitDollars * 1_000_000) {
			unrunSuites = unfinishedSuites.slice(suiteIndex)
		}
	}
	// Name the lowest whole dollar limit that stays above the spend of every unfinished suite.
	return { unrunSuites, finishLimitDollars: Math.floor(neededMicrodollars / 1_000_000) + 1 }
}

// Print each unrun suite with its estimate, then the limit that would finish the run.
function printReleaseStop({ unrunSuites, finishLimitDollars }: ReleaseStop): void {
	console.table(unrunSuites.map(({ key, estimate }) => ({ key, estimate })))
	// Say so if the spend record takes no limit that high.
	if (finishLimitDollars > DEFAULT_LIMIT_DOLLARS) {
		console.log("No limit finishes the run on this spend record. Its highest limit is", DEFAULT_LIMIT_DOLLARS)
		return
	}
	console.log("Limit that would finish the run", finishLimitDollars)
}
