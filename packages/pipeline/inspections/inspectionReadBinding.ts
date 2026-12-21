// the binding of an Inspection's read to its model and mode, and the selection that an incremental read pins for the
// attempts after its first
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { and, eq, isNull, or } from "drizzle-orm"
import { readInspectionStep } from "./inspectionCost"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { PinnedInspectionRow } from "./pinnedInspection"

// the step that holds the paths and the excerpts of an incremental read's selection
const READ_SELECTION_STEP_KEY = "read-selection"

// an incremental read's selection as its step stores it
type PinnedReadSelection = { paths: string[]; excerpts: [string, string][] }

// what the finding pass reads: the read mode, the selected paths and excerpts, and whether the read lost its baseline
export type InspectionFindingReadInputs = {
	readMode: "full" | "incremental"
	selectedPaths?: string[]
	excerpts?: ReadonlyMap<string, string>
	// a read pinned as incremental whose baseline is unusable. it records the baseline gap and stores no read evidence
	isBaselineLost: boolean
	// a read that lost its baseline before any attempt pinned its selection. it closes before its first finding step
	isIncrementalReadInterrupted: boolean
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

/**
 * Stores an incremental plan's paths and excerpts once, before the first finding step, so that an attempt that loses
 * the baseline reads the same files.
 */
export async function pinInspectionReadSelection(
	pinnedInspection: Pick<PinnedInspectionRow, "inspectionId" | "topicId">,
	readPlan: Pick<InspectionReadPlan, "decision">,
): Promise<void> {
	// pin only an incremental plan's selection
	const { decision: readDecision } = readPlan
	if (readDecision.mode !== "incremental") {
		return
	}
	// store the first attempt's selection. a later attempt with the same baseline plans the same one
	const pinnedSelection: PinnedReadSelection = {
		paths: readDecision.paths,
		excerpts: [...(readDecision.excerpts ?? [])],
	}
	await db
		.insert(inspectionSteps)
		.values({
			inspectionId: pinnedInspection.inspectionId,
			topicId: pinnedInspection.topicId,
			revision: 0,
			stepKey: READ_SELECTION_STEP_KEY,
			payload: pinnedSelection,
		})
		.onConflictDoNothing()
}

/**
 * Returns what the finding pass reads. A read pinned as incremental that lost its baseline reads its pinned selection
 * in incremental mode. If no attempt pinned one, the read is interrupted and reads what its plan selected. A degraded
 * read that kept its baseline keeps its Inspection's pinned mode and selection.
 */
export async function loadFindingReadInputs(
	pinnedInspection: Pick<PinnedInspectionRow, "inspectionId" | "readAlias" | "readMode">,
	readPlan: Pick<InspectionReadPlan, "decision" | "isBaselineUnusable" | "readerFailure">,
): Promise<InspectionFindingReadInputs> {
	// read the plan's own selection
	const { decision: readDecision } = readPlan
	const plannedReadInputs = {
		readMode: readDecision.mode,
		selectedPaths: readDecision.mode === "incremental" ? readDecision.paths : undefined,
		excerpts: readDecision.excerpts,
	}
	// a read that lost its baseline closes as a lost baseline does, whether or not its read is degraded
	const isBaselineLost = hasPinnedReadLostBaseline(pinnedInspection, readPlan)
	if (readPlan.readerFailure && pinnedInspection.readAlias && !isBaselineLost) {
		return loadDegradedReadInputs(pinnedInspection, plannedReadInputs)
	}
	if (!isBaselineLost) {
		return { ...plannedReadInputs, isBaselineLost: false, isIncrementalReadInterrupted: false }
	}

	// read the selection that an earlier attempt pinned, if any
	const pinnedSelection = await readInspectionStep<PinnedReadSelection>(
		pinnedInspection.inspectionId,
		READ_SELECTION_STEP_KEY,
	)
	if (!pinnedSelection) {
		return { ...plannedReadInputs, isBaselineLost: true, isIncrementalReadInterrupted: true }
	}
	return {
		readMode: "incremental",
		selectedPaths: pinnedSelection.paths,
		excerpts: new Map(pinnedSelection.excerpts),
		isBaselineLost: true,
		isIncrementalReadInterrupted: false,
	}
}

// keep the pinned mode of a degraded read, and the selection that an incremental read pinned. a map with no imports
// selects other neighbors
async function loadDegradedReadInputs(
	pinnedInspection: Pick<PinnedInspectionRow, "inspectionId" | "readMode">,
	plannedReadInputs: Pick<InspectionFindingReadInputs, "readMode" | "selectedPaths" | "excerpts">,
): Promise<InspectionFindingReadInputs> {
	// read every file of a read pinned as full
	const keptBaselineInputs = { isBaselineLost: false, isIncrementalReadInterrupted: false }
	if (pinnedInspection.readMode === "full") {
		return { readMode: "full", selectedPaths: undefined, excerpts: undefined, ...keptBaselineInputs }
	}
	// read the selection that an earlier attempt pinned, or the plan's own on the first attempt
	const pinnedSelection = await readInspectionStep<PinnedReadSelection>(
		pinnedInspection.inspectionId,
		READ_SELECTION_STEP_KEY,
	)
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
