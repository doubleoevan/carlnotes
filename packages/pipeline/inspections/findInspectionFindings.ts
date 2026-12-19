// an Inspection's finding work: the inspection kind's finder, looked up in one map, then the architecture read in the
// same activity and stage. both resume from the checkpoint: a pass with an ending is not made again, and an
// architecture read on the checkpoint is not read again. the finder takes its checkpoint store from its caller, and the
// evaluation scripts pass none
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { currentInspectionModel, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { toInspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpointStore,
	type InspectionFindingPassCheckpoint,
	type InspectionFindingPassEnding,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toArchitectureAndRecheckLimitCents, toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { type InspectionFinderOptions, runInspectionFindingPass } from "./inspectionFinder"
import { inspectionPolicyKey, selectInspectionSnapshotFiles } from "./inspectionScopes"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { findPackageChangeFindings, type PackageChangeRead } from "./packageChangeFinder"
import {
	EMPTY_ARCHITECTURE,
	type InspectionArchitecture,
	readInspectionArchitecture,
} from "./readInspectionArchitecture"
import type { InspectionContext } from "./readInspectionContext"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { redactInspectionModelFiles } from "./secretValues"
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

// the snapshot, its source read, the commit's tree, the context, the reserved cents and the store of the finding work
export type FindInspectionFindingsOptions = {
	packageChangeRead?: PackageChangeRead
	inspectionKind: InspectionKind
	readerVersion?: 1 | 2
	scopedReads?: boolean
	stopRequested?: () => Promise<boolean>
	findingBudgetCents?: number | null
	readMode?: "full" | "incremental"
	// whether a deploy changed the map version under this incremental read. the read closes before the next step
	isIncrementalReadInterrupted?: boolean
	// the selected files, the commit's tree, the context and the module paths
	selectedPaths?: string[]
	excerpts?: ReadonlyMap<string, string>
	snapshotFiles: Map<string, string>
	sourceRead: InspectionSourceRead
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
	let pass = startFindingPass(options, storedCheckpoint?.pass)
	pass.applicableSubjects ??= toInspectionApplicableSubjects(options)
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
		const { files: selectedFiles, dependencyFiles } = finderEvidence(options)
		pass = await INSPECTION_FINDERS[inspectionKind]({
			...options,
			stopRequested: pass.isIncrementalReadInterrupted ? async () => true : options.stopRequested,
			dependencyFiles,
			modelFiles: redactInspectionModelFiles(inspectionKind, selectedFiles, snapshotFiles),
			snapshotFiles: selectedFiles,
			pass,
			savePass,
		})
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

// the stored pass or a fresh pass, under the Budget that the reservation allows
function startFindingPass(
	options: Omit<FindInspectionFindingsOptions, "checkpointStore">,
	storedPass: InspectionFindingPassCheckpoint | undefined,
): InspectionFindingPassCheckpoint {
	const { inspectionKind, reservedCents, context } = options
	const budgetDollars =
		Math.min(
			options.findingBudgetCents ?? Infinity,
			toInspectionFindingPassBudgetCents(inspectionKind, reservedCents),
		) / 100
	const pass: InspectionFindingPassCheckpoint = storedPass ?? {
		...toFreshInspectionFindingPass(budgetDollars),
		subjectIndex: options.readerVersion === 1 ? undefined : 0,
	}
	// keep the policy key and the model that the pass started with
	if (options.scopedReads) {
		pass.usage.policyKey ??= inspectionPolicyKey(inspectionKind)
		pass.usage.inspectionModel ??= currentInspectionModel(inspectionKind)
	}
	if (options.isIncrementalReadInterrupted && !pass.ending) {
		pass.isIncrementalReadInterrupted = true
	}

	// the database charges a turn before the checkpoint uploads. recover the missing spend without a second charge
	const chargedPassDollars = (options.chargedDollars ?? 0) - context.costDollars
	// let the scoped finder list its applicable unread subjects before the recovered spend closes the pass at its Budget
	const closeBeforePlanning = !options.scopedReads || inspectionKind === "upgrades"
	return toBudgetedFindingPass(pass, budgetDollars, chargedPassDollars, closeBeforePlanning)
}

function finderEvidence(findingOptions: FindInspectionFindingsOptions): {
	files: Map<string, string>
	dependencyFiles?: Map<string, string>
} {
	const { inspectionKind, snapshotFiles } = findingOptions
	const selectedFiles = selectInspectionSnapshotFiles(
		snapshotFiles,
		findingOptions.selectedPaths,
		inspectionKind,
		findingOptions.excerpts,
	)
	// Let the isolated dependency scan check unchanged imports without widening the model's tools.
	const dependencyFiles =
		findingOptions.scopedReads &&
		inspectionKind === "quality" &&
		selectedFiles !== snapshotFiles &&
		[...selectedFiles.keys()].some((filePath) => /(?:^|\/)package\.json$/.test(filePath))
			? snapshotFiles
			: undefined
	// Keep static evidence separate from the model's selection.
	return { files: selectedFiles, dependencyFiles }
}

function toBudgetedFindingPass(
	stored: InspectionFindingPassCheckpoint,
	budgetDollars: number,
	chargedPassDollars: number,
	closeBeforePlanning: boolean,
): InspectionFindingPassCheckpoint {
	let findingPass = { ...stored, budgetDollars: Math.min(stored.budgetDollars, budgetDollars) }
	if (!findingPass.ending && chargedPassDollars > findingPass.spentDollars) {
		findingPass = { ...findingPass, spentDollars: chargedPassDollars }
		if (closeBeforePlanning && chargedPassDollars >= findingPass.budgetDollars) {
			findingPass = { ...findingPass, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}
	}

	return findingPass
}
