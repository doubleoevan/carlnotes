// the binding of an Inspection's read to its model and mode, and the selection that an incremental read pins for the
// attempts after its first
import { type DbTransaction, db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { and, eq, isNull, notExists, or } from "drizzle-orm"
import { readInspectionStep } from "./inspectionCost"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { PinnedInspectionRow } from "./pinnedInspection"

// the step that holds the paths and the excerpts of an incremental read's selection
const READ_SELECTION_STEP_KEY = "read-selection"
// Recover a mode switch that committed before the first full checkpoint reached storage.
const FULL_REPLAN_STEP_KEY = "full-replan"
const SELECTION_CHANGED = "Inspection selection changed"

// an incremental read's selection as its step stores it
type PinnedReadSelection = { paths: string[]; excerpts: [string, string][] }

// what the finding pass reads: the read mode, the selected paths and excerpts, and whether the read lost its baseline
export type InspectionFindingReadInputs = {
	readMode: "full" | "incremental"
	selectedPaths?: string[]
	excerpts?: ReadonlyMap<string, string>
	// a read pinned as incremental whose baseline is unusable. it records the baseline gap and stores no read evidence
	isBaselineLost: boolean
	shouldRestartFullRead?: boolean
}

/**
 * Checks whether a read pinned as incremental finds its baseline unusable, on a map of an earlier version or unreadable.
 */
export function hasPinnedReadLostBaseline(
	pinnedInspection: Pick<PinnedInspectionRow, "readAlias" | "readMode">,
	readPlan: Pick<InspectionReadPlan, "isBaselineUnusable">,
): boolean {
	return Boolean(
		pinnedInspection.readAlias && pinnedInspection.readMode === "incremental" && readPlan.isBaselineUnusable,
	)
}

function readPinnedSelection(inspectionId: string): Promise<PinnedReadSelection | undefined> {
	return readInspectionStep<PinnedReadSelection>(inspectionId, READ_SELECTION_STEP_KEY)
}

// Keep the first committed selection or resume boundary across retries.
async function writeReadBinding(
	transaction: DbTransaction,
	{ inspectionId, topicId }: Pick<PinnedInspectionRow, "inspectionId" | "topicId">,
	step:
		| { stepKey: typeof READ_SELECTION_STEP_KEY; payload: PinnedReadSelection }
		| { stepKey: typeof FULL_REPLAN_STEP_KEY; payload: { throughStep: number } },
): Promise<void> {
	await transaction
		.insert(inspectionSteps)
		.values({ inspectionId, topicId, revision: 0, ...step })
		.onConflictDoNothing()
}

// Serialize the first selection with a competing retry that must bind a full read.
async function lockIncrementalRead(transaction: DbTransaction, inspectionId: string): Promise<void> {
	const [running] = await transaction
		.select({ id: inspections.id })
		.from(inspections)
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.status, "running"),
				or(eq(inspections.readMode, "incremental"), isNull(inspections.readMode)),
			),
		)
		.for("update")
	// Reject attempts that outlived their original mode.
	if (!running) {
		throw new Error(SELECTION_CHANGED)
	}
}

/**
 * Stores an incremental plan's paths and excerpts once, before the first finding step, so that an attempt that loses
 * the baseline reads the same files.
 */
export async function pinInspectionReadSelection(
	pinnedInspection: Pick<PinnedInspectionRow, "inspectionId" | "topicId" | "readMode" | "readAlias">,
	readPlan: Pick<InspectionReadPlan, "decision" | "isBaselineUnusable">,
): Promise<void> {
	// pin only an incremental plan's selection
	const { decision: readDecision } = readPlan
	if (
		readDecision.mode !== "incremental" ||
		pinnedInspection.readMode === "full" ||
		hasPinnedReadLostBaseline(pinnedInspection, readPlan)
	) {
		return
	}
	// store the first attempt's selection. a later attempt with the same baseline plans the same one
	const pinnedSelection: PinnedReadSelection = {
		paths: readDecision.paths,
		excerpts: [...(readDecision.excerpts ?? [])],
	}
	await db.transaction(async (transaction) => {
		await lockIncrementalRead(transaction, pinnedInspection.inspectionId)
		// Pin the first selection while the mode is locked.
		await writeReadBinding(transaction, pinnedInspection, {
			stepKey: READ_SELECTION_STEP_KEY,
			payload: pinnedSelection,
		})
	})
}

/**
 * Returns what the finding pass reads. A read pinned as incremental that lost its baseline reads its pinned selection
 * in incremental mode. If no attempt pinned one, the worker binds the new full plan before charging a step.
 */
export async function loadFindingReadInputs(
	pinnedInspection: Pick<PinnedInspectionRow, "inspectionId" | "topicId" | "readAlias" | "readMode" | "readReasons">,
	readPlan: Pick<InspectionReadPlan, "decision" | "isBaselineUnusable" | "readerFailure">,
	priorStep?: number,
): Promise<InspectionFindingReadInputs> {
	// read the plan's own selection
	const { decision: readDecision } = readPlan
	const plannedReadInputs = {
		readMode: readDecision.mode,
		selectedPaths: readDecision.mode === "incremental" ? readDecision.paths : undefined,
		excerpts: readDecision.excerpts,
	}
	if (!hasPinnedReadLostBaseline(pinnedInspection, readPlan)) {
		// preserve the confirmed mode when a degraded map describes fewer neighbors
		const inputs =
			readPlan.readerFailure && pinnedInspection.readAlias
				? await loadDegradedReadInputs(pinnedInspection, plannedReadInputs)
				: { ...plannedReadInputs, isBaselineLost: false }
		// reopen the earlier cursor only until the first full step lands
		if (
			priorStep !== undefined &&
			pinnedInspection.readMode === "full" &&
			pinnedInspection.readReasons?.includes("baseline")
		) {
			const replan = await readInspectionStep<{ throughStep: number }>(
				pinnedInspection.inspectionId,
				FULL_REPLAN_STEP_KEY,
			)
			if (replan && priorStep <= replan.throughStep) {
				return { ...inputs, shouldRestartFullRead: true }
			}
		}
		return inputs
	}

	// read the selection that an earlier attempt pinned, if any
	const pinnedSelection = await readPinnedSelection(pinnedInspection.inspectionId)
	if (!pinnedSelection) {
		// Bind the full plan before the first charge and preserve a competing selection.
		await db.transaction(async (transaction) => {
			await lockIncrementalRead(transaction, pinnedInspection.inspectionId)
			// Check for a selection in a fresh statement after acquiring the lock.
			const selection = transaction
				.select({ id: inspectionSteps.inspectionId })
				.from(inspectionSteps)
				.where(
					and(
						eq(inspectionSteps.inspectionId, pinnedInspection.inspectionId),
						eq(inspectionSteps.stepKey, READ_SELECTION_STEP_KEY),
					),
				)
			// Keep the first caller's model while replacing the unusable plan.
			const [bound] = await transaction
				.update(inspections)
				.set({
					readMode: "full",
					readReasons: [...new Set(["baseline", ...(readDecision.reasons ?? [])])],
					baseCommitSha: null,
				})
				.where(
					and(
						eq(inspections.id, pinnedInspection.inspectionId),
						eq(inspections.status, "running"),
						eq(inspections.readAlias, pinnedInspection.readAlias ?? ""),
						notExists(selection),
					),
				)
				.returning({ id: inspections.id })
			// Retry from the winning selection if a pin arrived first.
			if (!bound) {
				throw new Error(SELECTION_CHANGED)
			}
			// Remember the old cursor until a full step has been checkpointed.
			if (priorStep !== undefined) {
				await writeReadBinding(transaction, pinnedInspection, {
					stepKey: FULL_REPLAN_STEP_KEY,
					payload: { throughStep: priorStep },
				})
			}
		})
		return {
			readMode: "full",
			selectedPaths: undefined,
			excerpts: undefined,
			isBaselineLost: false,
			shouldRestartFullRead: priorStep === undefined ? undefined : true,
		}
	}
	return {
		readMode: "incremental",
		selectedPaths: pinnedSelection.paths,
		excerpts: new Map(pinnedSelection.excerpts),
		isBaselineLost: true,
	}
}

// keep the pinned mode of a degraded read, and the selection that an incremental read pinned. a map with no imports
// selects other neighbors
async function loadDegradedReadInputs(
	pinnedInspection: Pick<PinnedInspectionRow, "inspectionId" | "readMode">,
	plannedReadInputs: Pick<InspectionFindingReadInputs, "readMode" | "selectedPaths" | "excerpts">,
): Promise<InspectionFindingReadInputs> {
	// read every file of a read pinned as full
	const keptBaselineInputs = { isBaselineLost: false }
	if (pinnedInspection.readMode === "full") {
		return { readMode: "full", selectedPaths: undefined, excerpts: undefined, ...keptBaselineInputs }
	}
	// read the selection that an earlier attempt pinned, or the plan's own on the first attempt
	const pinnedSelection = await readPinnedSelection(pinnedInspection.inspectionId)
	if (!pinnedSelection) {
		return { ...plannedReadInputs, ...keptBaselineInputs }
	}
	return {
		readMode: "incremental",
		selectedPaths: pinnedSelection.paths,
		excerpts: new Map(pinnedSelection.excerpts),
		...keptBaselineInputs,
	}
}

/**
 * Binds the model and the mode of a scheduled or creation read before its first charge and rejects a conflicting retry.
 */
export async function pinInspectionRead(
	pinnedInspection: PinnedInspectionRow,
	readPlan: Pick<InspectionReadPlan, "aiModelAlias" | "isBaselineUnusable" | "readerFailure"> & {
		decision: Pick<InspectionReadPlan["decision"], "mode">
	},
): Promise<void> {
	// reject a retry that changes the bound model or mode
	const { aiModelAlias, decision: readDecision } = readPlan
	if (pinnedInspection.readAlias) {
		// keep the confirmed mode of an incremental read that lost its baseline, and of a degraded read
		const hasReadModeChanged =
			readDecision.mode !== pinnedInspection.readMode &&
			!hasPinnedReadLostBaseline(pinnedInspection, readPlan) &&
			!readPlan.readerFailure
		// reject another model or another mode
		if (aiModelAlias !== pinnedInspection.readAlias || hasReadModeChanged) {
			throw new Error("Inspection estimate changed")
		}
		return
	}
	// leave older workflows on their original binding
	if (pinnedInspection.findingBudgetCents == null) {
		return
	}
	// only accept the first binding or an identical retry
	const [boundInspectionRow] = await db
		.update(inspections)
		.set({ readAlias: aiModelAlias, readMode: readDecision.mode })
		.where(
			and(
				eq(inspections.id, pinnedInspection.inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.commitSha, pinnedInspection.commitSha),
				or(
					isNull(inspections.readAlias),
					and(eq(inspections.readAlias, aiModelAlias), eq(inspections.readMode, readDecision.mode)),
				),
			),
		)
		.returning({ id: inspections.id })
	if (!boundInspectionRow) {
		throw new Error("Inspection estimate changed")
	}
}
