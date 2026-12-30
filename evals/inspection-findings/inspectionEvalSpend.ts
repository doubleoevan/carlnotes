import type { InspectionModel } from "@carlnotes/contracts/enums"
import { privatePath } from "../evalPrivate"
// keep one durable spend limit across every evaluation process of a change

import { Database } from "bun:sqlite"
import { AsyncLocalStorage } from "node:async_hooks"
import { realpathSync } from "node:fs"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"

// the default spend limit in dollars. INSPECTION_EVAL_LIMIT_DOLLARS may lower the limit
export const DEFAULT_LIMIT_DOLLARS = 200
const refusals: ReservationRefusal[] = []

// identify the exact fixture and round without logging request or response content
export const evalRound = new AsyncLocalStorage<{ suite: string; round: number }>()
type EvalCall = Partial<
	Pick<
		InspectionModelAttempt,
		| "tokens"
		| "rates"
		| "durationMs"
		| "tools"
		| "inspectionId"
		| "role"
		| "subject"
		| "step"
		| "logicalCallId"
		| "attempt"
		| "alias"
		| "startedAt"
		| "modelId"
		| "modelSource"
		| "stopReason"
		| "opusFallback"
	>
> & {
	readMode?: "full" | "incremental"
}
type EvalCharge = Pick<InspectionModelAttempt, "id" | "costDollars" | "status"> & EvalCall
type ReservationRefusal = EvalCall & {
	attemptId: string
	status: InspectionModelAttempt["status"]
	requestedCents: number | null
	reason: "limit" | "missingPrice" | "ledgerError"
	ledgerMicrodollars: number | null
	limitMicrodollars: number
}

type DescribeRefusalOptions = {
	call: EvalCharge
	reason: ReservationRefusal["reason"]
	ledgerMicrodollars: number | null
	limitMicrodollars: number
	requestedCents?: number
}

function describeRefusal({
	call,
	reason,
	ledgerMicrodollars,
	limitMicrodollars,
	requestedCents,
}: DescribeRefusalOptions): ReservationRefusal {
	// keep only fixed routing fields and identifiers
	const { inspectionId, readMode, role, step, subject, alias } = call
	const { logicalCallId, attempt, startedAt } = call
	return {
		inspectionId,
		readMode,
		role,
		step,
		subject,
		alias,
		// distinguish physical retries of the same logical call
		logicalCallId,
		attempt,
		startedAt,
		attemptId: call.id,
		status: call.status,
		// distinguish missing prices from a request that would reach the limit
		requestedCents: requestedCents ?? null,
		reason,
		ledgerMicrodollars,
		limitMicrodollars,
	}
}

class RefusedReservation extends Error {
	constructor(readonly refusal: ReservationRefusal) {
		super("Inspection evaluation spend limit reached or price missing")
	}
}

/**
 * Returns the default spend limit in dollars, or a lower limit that INSPECTION_EVAL_LIMIT_DOLLARS names.
 */
export function readEvalLimitDollars(limitSetting: string | undefined): number {
	if (limitSetting === undefined) {
		return DEFAULT_LIMIT_DOLLARS
	}

	// refuse an empty value too. Number reads an empty value as 0
	const limitDollars = limitSetting.trim() ? Number(limitSetting) : Number.NaN
	if (!(limitDollars > 0 && limitDollars <= DEFAULT_LIMIT_DOLLARS)) {
		throw new Error(`INSPECTION_EVAL_LIMIT_DOLLARS must be above 0 and at most ${DEFAULT_LIMIT_DOLLARS}`)
	}
	return limitDollars
}

// open a spend record with every table that an admission or a read of the record needs
function openSpendDatabase(spendRecordPath: string): Database {
	// wait for another process's transaction and hold each charge at its reserved or settled amount
	const spendDatabase = new Database(spendRecordPath, { create: true })
	spendDatabase.exec("PRAGMA busy_timeout=10000")
	spendDatabase.exec(
		"CREATE TABLE IF NOT EXISTS charges (id TEXT PRIMARY KEY, amount INTEGER NOT NULL, pending INTEGER NOT NULL)",
	)
	// preserve each denied request independently of the charge total
	spendDatabase.exec(
		"CREATE TABLE IF NOT EXISTS refused_reservations (attempt_id TEXT NOT NULL, details TEXT NOT NULL)",
	)
	// keep route evidence separate from charge admission
	spendDatabase.exec("CREATE TABLE IF NOT EXISTS model_attempts (id TEXT PRIMARY KEY, details TEXT NOT NULL)")
	// keep each admitted hold's maximum, which a settled charge no longer shows
	spendDatabase.exec("CREATE TABLE IF NOT EXISTS admitted_holds (attempt_id TEXT PRIMARY KEY, amount INTEGER NOT NULL)")
	return spendDatabase
}

/**
 * Returns a spend record's total with its pending holds, and the largest hold that the spend record has admitted.
 * Throws an error if a charge has no hold, because the record's largest hold is then unknown.
 */
export function readEvalSpendRecord(spendRecordPath: string): {
	microdollars: number
	largestHoldMicrodollars: number
} {
	const spendDatabase = openSpendDatabase(spendRecordPath)
	try {
		// read the total and the largest hold in one statement, so that both come from the same moment
		const spendTotals = spendDatabase
			.query<{ microdollars: number; largestHoldMicrodollars: number; hasUnknownHold: number }, []>(
				`SELECT (SELECT coalesce(sum(amount),0) FROM charges) AS microdollars,
					(SELECT coalesce(max(amount),0) FROM admitted_holds) AS largestHoldMicrodollars,
					EXISTS (SELECT 1 FROM charges WHERE id NOT IN (SELECT attempt_id FROM admitted_holds)) AS hasUnknownHold`,
			)
			.get()

		// a record from before holds were kept would make a suite look as if it fits
		if (spendTotals?.hasUnknownHold) {
			throw new Error("The spend record has a charge with no hold. Set INSPECTION_EVAL_LEDGER to a new file")
		}
		return {
			microdollars: spendTotals?.microdollars ?? 0,
			largestHoldMicrodollars: spendTotals?.largestHoldMicrodollars ?? 0,
		}
	} finally {
		spendDatabase.close()
	}
}

/**
 * Shares the evaluation allowance across arms, retries and process restarts.
 */
export function createEvalSpendRecord(
	spendRecordPath: string,
	limitDollars = DEFAULT_LIMIT_DOLLARS,
): {
	record: (modelAttempt: EvalCharge, pendingCents?: number) => void
	recordWhenReady: (modelAttempt: EvalCharge, pendingCents?: number) => Promise<void>
	totalMicrodollars: () => number
	close: () => void
} {
	// open the shared charge ledger before reserving any attempt
	const spendDatabase = openSpendDatabase(spendRecordPath)
	const limitMicrodollars = limitDollars * 1_000_000
	// serialize admissions even when separate processes run concurrently
	const totalSpendQuery = spendDatabase.query<{ amount: number }, []>(
		"SELECT coalesce(sum(amount),0) AS amount FROM charges",
	)
	const recordAttempt = spendDatabase.transaction((modelAttempt: EvalCharge, pendingCents?: number) => {
		saveModelAttempt(spendDatabase, modelAttempt)
		// retain unresolved charges until a real cost arrives
		if (modelAttempt.status !== "pending") {
			if (modelAttempt.costDollars !== null) {
				const costMicrodollars = Math.ceil(modelAttempt.costDollars * 1_000_000)
				spendDatabase.run("UPDATE charges SET amount = ?, pending = 0 WHERE id = ? AND pending = 1", [
					costMicrodollars,
					modelAttempt.id,
				])
			}
			return
		}

		// capture the balance while the same transaction owns admission
		const pendingMicrodollars = (pendingCents ?? 0) * 10_000
		const ledgerMicrodollars = totalSpendQuery.get()?.amount ?? 0
		const hasPrice = Number.isSafeInteger(pendingMicrodollars) && pendingMicrodollars > 0
		if (!hasPrice || ledgerMicrodollars + pendingMicrodollars >= limitMicrodollars) {
			// commit the refusal before signaling failure so it survives an interrupted fixture
			const reason = hasPrice ? "limit" : "missingPrice"
			const refusal = describeRefusal({
				call: modelAttempt,
				requestedCents: pendingCents,
				reason,
				ledgerMicrodollars,
				limitMicrodollars,
			})
			// keep denied calls separate from billable charges
			spendDatabase.run("INSERT INTO refused_reservations VALUES (?, ?)", [modelAttempt.id, JSON.stringify(refusal)])
			return refusal
		}
		// hold the reserved amount until the model attempt's final cost arrives, and keep the hold's size after that
		spendDatabase.run("INSERT INTO charges VALUES (?, ?, 1)", [modelAttempt.id, pendingMicrodollars])
		spendDatabase.run("INSERT INTO admitted_holds VALUES (?, ?)", [modelAttempt.id, pendingMicrodollars])
	})
	function record(attempt: EvalCharge, pendingCents?: number): void {
		// throw outside the transaction to keep the refusal without charging it
		const refusal = recordAttempt.immediate(attempt, pendingCents)
		if (refusal) {
			throw new RefusedReservation(refusal)
		}
	}

	// wait only for attempts this process can settle
	const inFlight = new Map<string, PromiseWithResolvers<void>>()
	const totalMicrodollars = (): number => totalSpendQuery.get()?.amount ?? 0
	async function recordWhenReady(attempt: EvalCharge, pendingCents?: number): Promise<void> {
		// A timeout can leave the final receipt pending. Only the database hold survives that request.
		const isUnconfirmedReceipt = attempt.status === "pending" && pendingCents === undefined && inFlight.has(attempt.id)
		if (attempt.status !== "pending" || isUnconfirmedReceipt) {
			// Wake the queue even if the settlement has no confirmed price.
			try {
				if (!isUnconfirmedReceipt) {
					record(attempt)
				}
			} finally {
				// Recheck the ledger once this process has no more work on the attempt.
				inFlight.get(attempt.id)?.resolve()
				inFlight.delete(attempt.id)
			}
			return
		}

		// Recheck the full reservation after a concurrent request releases its maximum.
		const pendingMicrodollars = (pendingCents ?? 0) * 10_000
		while (inFlight.size && pendingMicrodollars > 0 && totalMicrodollars() + pendingMicrodollars >= limitMicrodollars) {
			await Promise.race([...inFlight.values()].map((hold) => hold.promise))
		}
		// Let the original transaction enforce the cap across processes before dispatch.
		record(attempt, pendingCents)
		inFlight.set(attempt.id, Promise.withResolvers<void>())
	}
	return {
		record,
		recordWhenReady,
		totalMicrodollars,
		close: () => spendDatabase.close(),
	}
}

// link each fixture's route to its charge without storing generated output
function saveModelAttempt(spendDatabase: Database, modelAttempt: EvalCharge): void {
	// retain only bounded identifiers, costs and stop codes for metered release rounds
	const round = evalRound.getStore()
	if (round) {
		const {
			id,
			inspectionId,
			role,
			logicalCallId,
			attempt,
			alias,
			modelId,
			modelSource,
			status,
			stopReason,
			opusFallback,
		} = modelAttempt
		const details = JSON.stringify({
			...round,
			step: modelAttempt.step,
			subject: modelAttempt.subject,
			durationMs: modelAttempt.durationMs,
			tokens: modelAttempt.tokens,
			rates: modelAttempt.rates,
			costDollars: modelAttempt.costDollars,
			tools: modelAttempt.tools?.map(({ name, resultBytes }) => ({ name, resultBytes })),
			inspectionId,
			role,
			logicalCallId,
			attempt,
			alias,
			modelId,
			modelSource,
			status,
			stopReason,
			opusFallback,
		})
		spendDatabase.run("INSERT OR REPLACE INTO model_attempts VALUES (?, ?)", [id, details])
	}
}

// Enable the shared allowance only for explicitly metered evaluation runs.
const spendRecordPath = Bun.env.INSPECTION_EVAL_LEDGER
// Bind both harnesses to the same account and to this part's allowance.
export function checkSharedLedger(
	path: string | undefined,
	inspectionLimit: string | undefined,
	shipLimit: string | undefined,
): void {
	// Keep samples, fixtures, retries and the release under a single cap.
	if (
		path !== privatePath("shared-reads-proof.sqlite") ||
		Number(inspectionLimit) !== 100 ||
		Number(shipLimit) !== 100
	) {
		throw Error("Shared Inspection evaluations require one private $100 ledger")
	}
}

// Keep every Swift role, including guide writing, on the same private development account.
export const swiftProof = Bun.env.EVAL_BUDGET_NAME === "swift-support-2560"
export const proofAccount = swiftProof ? "swift-support-2560" : "shared-reads-proof"
export const proofProxy = swiftProof ? "http://127.0.0.1:46256" : "http://127.0.0.1:46192"
export const proofDirectory = swiftProof ? "swift-support-2560-discovery" : "file-read-evidence"

export function checkSwiftLedger(env: Partial<Record<string, string | undefined>>, hasStopped: boolean) {
	// Check both spending limits against the same ledger and proxy.
	const limit = env.EVAL_LIMIT_DOLLARS
	if (
		env.INSPECTION_EVAL_LEDGER !== privatePath("swift-support-2560.sqlite") ||
		// Require a recorded stop before increasing the cap.
		env.LITELLM_BASE_URL !== "http://127.0.0.1:46256" ||
		env.INSPECTION_EVAL_LIMIT_DOLLARS !== limit ||
		(limit !== "100" && !(limit === "200" && hasStopped)) ||
		env.DATABASE_URL ||
		env.REDIS_URL !== "redis://127.0.0.1:1"
	) {
		throw Error(
			"Swift evaluations require the isolated proxy and one private ledger. Start at $100 and raise to $200 only after a stop.",
		)
	}
}

// Confirm a durable reservation refusal before accepting the higher allowance.
function stoppedAtFirstLimit() {
	const db = openSpendDatabase(privatePath("swift-support-2560.sqlite"))
	try {
		return (
			db
				.query(
					"SELECT 1 FROM refused_reservations WHERE json_extract(details,'$.limitMicrodollars') = 100000000 LIMIT 1",
				)
				.get() !== null
		)
	} finally {
		db.close()
	}
}

if (swiftProof) {
	checkSwiftLedger(Bun.env, Bun.env.EVAL_LIMIT_DOLLARS === "200" && stoppedAtFirstLimit())
}
if (Bun.env.EVAL_BUDGET_NAME === "shared-reads-proof") {
	checkSharedLedger(spendRecordPath, Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS, Bun.env.EVAL_LIMIT_DOLLARS)
}
// Refuse a cap with no durable account.
if (Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS && !spendRecordPath) {
	throw new Error("INSPECTION_EVAL_LIMIT_DOLLARS needs INSPECTION_EVAL_LEDGER, which records the spend it limits")
}
const limitDollars = readEvalLimitDollars(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS)
const evalSpendRecord = spendRecordPath ? createEvalSpendRecord(spendRecordPath, limitDollars) : undefined

// Route only the private synthetic harness through its exact-request replay recorder.
// Live calls made by that recorder use the ordinary hold and settlement below.
type FixtureRecorder = (
	attempt: InspectionModelAttempt,
	hold: number | undefined,
	charge: () => Promise<void>,
) => Promise<void>
export const fixtureRecorder = new AsyncLocalStorage<FixtureRecorder>()

/**
 * Reserves a pending charge for one model attempt and records its cost under its original attempt id.
 */
export async function recordEvalSpend(
	modelAttempt: InspectionModelAttempt & EvalCall,
	pendingCents?: number,
): Promise<void> {
	const recorder = fixtureRecorder.getStore()
	if (recorder && Bun.env.EVAL_BUDGET_NAME === proofAccount) {
		return recorder(modelAttempt, pendingCents, () => recordPhysicalAttempt(modelAttempt, pendingCents))
	}
	return recordPhysicalAttempt(modelAttempt, pendingCents)
}
async function recordPhysicalAttempt(
	modelAttempt: InspectionModelAttempt & EvalCall,
	pendingCents?: number,
): Promise<void> {
	try {
		await evalSpendRecord?.recordWhenReady(modelAttempt, pendingCents)
	} catch (error) {
		// distinguish a storage error from a denied reservation without exposing provider errors
		const refusal =
			error instanceof RefusedReservation
				? error.refusal
				: describeRefusal({
						call: modelAttempt,
						requestedCents: pendingCents,
						reason: "ledgerError",
						ledgerMicrodollars: null,
						limitMicrodollars: limitDollars * 1_000_000,
					})
		// retain every failure even when a provider converts it into a partial read
		refusals.push(refusal)
		console.error("Ledger refusal", JSON.stringify(refusal))
		throw error
	}
}

/** Return only this process's refusals so a higher limit can resume a prior gate. */
export function evaluationSpend(): { refused: boolean; microdollars: number; refusals?: ReservationRefusal[] } {
	return {
		refused: refusals.length > 0,
		microdollars: evalSpendRecord?.totalMicrodollars() ?? 0,
		...(refusals.length ? { refusals: [...refusals] } : {}),
	}
}

// Include pending holds in planning. An offline run carries no implicit allowance.
export function remainingInspectionDollars(): number {
	return Math.max(0, (evalSpendRecord ? limitDollars : 0) - evaluationSpend().microdollars / 1e6)
}

// Hold one exclusive owner across resume, dispatch and the last checkpoint.
// A separate SQLite lock leaves charge transactions available and releases automatically on exit.
export async function withReleaseLedger(path: string, run: () => Promise<number>): Promise<number> {
	const owner = new Database(`${realpathSync(path)}.lock`)
	try {
		owner.run("PRAGMA busy_timeout = 0")
		owner.run("BEGIN EXCLUSIVE")
		return await run()
	} finally {
		// Release the lock on success, failure or interruption.
		owner.close()
	}
}

// Bind the private qualification run to the same Opus pair on every arm, including predecessors.
export function proofAnalyzer(reader: InspectionModel | undefined): InspectionModel | undefined {
	if (Bun.env.EVAL_BUDGET_NAME !== proofAccount) {
		return undefined
	}
	// Require the exact authorized reader even before the first receipt.
	if (reader !== "anthropicStandard") {
		throw Error("Shared read proof requires the Opus reader")
	}
	return reader
}
