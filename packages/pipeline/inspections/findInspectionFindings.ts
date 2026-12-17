// an Inspection's finding work: the inspection kind's finder, looked up in one map, then the architecture read in the
// same activity and stage. both resume from the checkpoint: a pass with an ending is not made again, and an
// architecture read on the checkpoint is not read again. the finder takes its checkpoint store from its caller, and the
// evaluation scripts pass none
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpointStore,
	type InspectionFindingPassCheckpoint,
	type InspectionFindingPassEnding,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toArchitectureAndRecheckLimitCents, toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { type InspectionFinderOptions, runInspectionFindingPass } from "./inspectionFinder"
import { isRulebookPath } from "./inspectionRulebook"
import { findPackageChangeFindings, type PackageChangeRead } from "./packageChangeFinder"
import {
	EMPTY_ARCHITECTURE,
	type InspectionArchitecture,
	readInspectionArchitecture,
} from "./readInspectionArchitecture"
import type { InspectionContext } from "./readInspectionContext"
import type { RepositoryTreeEntry } from "./repositoryReader"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// a finder: a function from the snapshot and the context to the ended pass with its verified reports
export type InspectionFinder = (options: InspectionFinderOptions) => Promise<InspectionFindingPassCheckpoint>

// each inspection kind's finder
const INSPECTION_FINDERS: Record<InspectionKind, InspectionFinder> = {
	performance: runInspectionFindingPass,
	quality: runInspectionFindingPass,
	upgrades: findPackageChangeFindings,
	security: runInspectionFindingPass,
}

// what the finding work reads: the snapshot, the commit's tree, the context, the cents reserved, and the store
export type FindInspectionFindingsOptions = {
	packageChangeRead?: PackageChangeRead
	inspectionKind: InspectionKind
	readerVersion?: 1 | 2
	readMode?: "full" | "incremental"
	// the selected files, the commit's tree, the context and the module paths
	selectedPaths?: string[]
	snapshotFiles: Map<string, string>
	treeEntries: RepositoryTreeEntry[]
	context: InspectionContext
	modulePaths: string[] | null
	litellmApiKey?: string
	// the Topic's active field notes, newest first, which the pass and the architecture read take as background
	fieldNotes?: string[]
	// the cents the start reserved, which the Budget and the architecture read's limit read
	reservedCents: number
	// The row includes paid turns whose checkpoint upload may have failed.
	chargedDollars?: number
	checkpointStore?: InspectionCheckpointStore
	// the activity's cancellation, which stops the pass between steps
	signal?: AbortSignal
}

// what the finding work returns: the verified findings, how the pass ended, what it used, and the architecture read
export type InspectionFindingsResult = {
	inspectionFindings: VerifiedInspectionFinding[]
	passEnding: InspectionFindingPassEnding
	usage: InspectionFindingUsage
	architecture: InspectionArchitecture
	// the dollars the architecture read spent of the limit it shares with the rechecks
	architectureDollars: number
}

/**
 * Runs the kind's finder from its checkpoint until it ends, then the architecture read, and returns both. The pass
 * starts with the Budget the reservation allows, or resumes with the Budget and the spend its checkpoint holds.
 */
export async function findInspectionFindings({
	checkpointStore = createMemoryCheckpointStore(),
	...options
}: FindInspectionFindingsOptions): Promise<InspectionFindingsResult> {
	// the pass at its stored step, or fresh, run until it ends. a pass that ended is not made again
	const { inspectionKind, reservedCents, snapshotFiles, treeEntries, context, litellmApiKey, fieldNotes } = options
	const storedCheckpoint = await checkpointStore.read()
	const preserved = storedCheckpoint ?? { architecture: null, rechecks: null }
	const budgetDollars = toInspectionFindingPassBudgetCents(inspectionKind, reservedCents) / 100
	let pass: InspectionFindingPassCheckpoint = storedCheckpoint?.pass ?? {
		...toFreshInspectionFindingPass(budgetDollars),
		subjectIndex: options.readerVersion === 1 ? undefined : 0,
	}
	// The database charge precedes the object upload. Recover missing spend without charging those turns again.
	const chargedPassDollars = (options.chargedDollars ?? 0) - context.costDollars
	pass = toBudgetedFindingPass(pass, budgetDollars, chargedPassDollars)
	// the kind's finder over the selected files, saving each step
	if (!pass.ending) {
		const savePass = (savedPass: InspectionFindingPassCheckpoint, stepDollars: number): Promise<void> =>
			checkpointStore.write(
				{
					...preserved,
					pass: savedPass,
				},
				stepDollars,
			)
		const files = selectedSnapshot(snapshotFiles, options.selectedPaths, inspectionKind)
		pass = await INSPECTION_FINDERS[inspectionKind]({ ...options, snapshotFiles: files, pass, savePass })
	}

	// the architecture read once, under the limit it shares with the rechecks, after any pass, one at its Budget too
	const ending = pass.ending ?? { status: "finished", riskPlaces: [] }
	let architecture = storedCheckpoint?.architecture ?? null
	const spentCents = Math.ceil(Math.max(pass.spentDollars + context.costDollars, options.chargedDollars ?? 0) * 100)
	const limitCents = toArchitectureAndRecheckLimitCents({ inspectionKind, reservedCents, spentCents })
	if (architecture && architecture.sharedLimitDollars > limitCents / 100) {
		// A smaller reservation also limits the field notes that read this checkpoint later.
		architecture = { ...architecture, sharedLimitDollars: limitCents / 100 }
		await checkpointStore.write({ ...preserved, pass, architecture }, 0)
	}
	if (!architecture) {
		const architectureOptions = { inspectionKind, litellmApiKey, treeEntries, snapshotFiles, fieldNotes, limitCents }
		const {
			architecture: read,
			dollars,
			isArchitectureIncomplete,
		} = await withInspectionStep("architecture", () =>
			readInspectionArchitecture({
				...architectureOptions,
				signal: options.signal,
				findings: pass.findings,
				riskPlaces: ending.riskPlaces,
			}),
		).catch((error) => {
			options.signal?.throwIfAborted()
			if (!checkpointStore.flush) {
				throw error
			}
			// keep verified reports usable without an architecture read.
			return { architecture: EMPTY_ARCHITECTURE, dollars: 0, isArchitectureIncomplete: true }
		})
		architecture = { read, dollars, isArchitectureIncomplete, sharedLimitDollars: limitCents / 100 }
		await checkpointStore.write(
			{ ...storedCheckpoint, pass, architecture, rechecks: storedCheckpoint?.rechecks ?? null },
			dollars,
		)
	}

	// the verified findings, the pass's ending and usage, and the architecture read with its cost
	return {
		inspectionFindings: pass.findings,
		passEnding: ending.status,
		usage: pass.usage,
		architecture: architecture.read,
		architectureDollars: architecture.dollars,
	}
}

/**
 * Returns the snapshot files that a finder reads: every file, or the selected paths with Quality's rulebook files.
 */
export function selectedSnapshot(
	files: Map<string, string>,
	paths: string[] | undefined,
	inspectionKind: InspectionKind,
): Map<string, string> {
	if (!paths || inspectionKind === "upgrades") {
		return files
	}
	const selectedInspectionPaths = new Set(paths)
	return new Map(
		[...files].filter(
			([path]) => selectedInspectionPaths.has(path) || (inspectionKind === "quality" && isRulebookPath(path)),
		),
	)
}

function toBudgetedFindingPass(
	stored: InspectionFindingPassCheckpoint,
	budgetDollars: number,
	chargedPassDollars: number,
): InspectionFindingPassCheckpoint {
	let findingPass = { ...stored, budgetDollars: Math.min(stored.budgetDollars, budgetDollars) }
	if (!findingPass.ending && chargedPassDollars > findingPass.spentDollars) {
		findingPass = { ...findingPass, spentDollars: chargedPassDollars }
		if (chargedPassDollars >= findingPass.budgetDollars) {
			findingPass = { ...findingPass, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}
	}

	return findingPass
}
