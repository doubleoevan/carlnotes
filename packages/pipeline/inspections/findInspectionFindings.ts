// an Inspection's finding work: the inspection kind's finder, looked up in one map, then the architecture read in the
// same activity and stage. both resume from the checkpoint: a pass with an ending is not made again, and an
// architecture read on the checkpoint is not read again. the finder takes its checkpoint store from its caller, and the
// evaluation scripts pass none
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { currentInspectionModel, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import type { PackageRepository } from "./dependencyAddresses"
import { inspectFileLeads } from "./inspectFileLeads"
import { toInspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpoint,
	type InspectionCheckpointStore,
	type InspectionFindingPassCheckpoint,
	type InspectionFindingPassEnding,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toArchitectureAndCheckLimitCents, toInspectionFindingPassBudgetCents } from "./inspectionCost"
import type { InspectionDecision } from "./inspectionDecisions"
import { runInspectionFindingPass } from "./inspectionFinder"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { inspectionPolicyKey, selectInspectionSnapshotFiles } from "./inspectionScopes"
import type { SkillReviewIdentities } from "./inspectionSkillHistory"
import type { InspectionEntryLoader } from "./inspectionSkillInputs"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { mergeInspectionEvidence } from "./mergeInspectionEvidence"
import { findPackageChangeFindings, type PackageChangeRead } from "./packageChangeFinder"
import { isPackageManifestPath } from "./packageManifestPaths"
import {
	EMPTY_ARCHITECTURE,
	type InspectionArchitecture,
	readInspectionArchitecture,
} from "./readInspectionArchitecture"
import type { InspectionContext } from "./readInspectionContext"
import { readServerNames, redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { hasSeveralQueries } from "./repeatedQueries"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { findThenReview } from "./reviewInspectionSkills"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// Share the ordinary finder contract between both analysis paths.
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
	skillSource?: SkillReviewIdentities & {
		metadata: Map<string, string>
		load?: InspectionEntryLoader
	}
	pinned?: InspectionFinderOptions["pinned"]
	prior?: InspectionFinderOptions["prior"]
	aiModelAlias?: InspectionFinderOptions["aiModelAlias"]
	fixturePair?: InspectionFinderOptions["fixturePair"]
	frozenRead?: InspectionFinderOptions["frozenRead"]
	useFileNotes?: boolean
	packageChangeRead?: PackageChangeRead
	// the repository that the files belong to, which decides the server names that a model may read
	repository: PackageRepository
	inspectionKind: InspectionKind
	readerVersion?: 1 | 2
	scopedReads?: boolean
	stopRequested?: () => Promise<boolean>
	findingBudgetCents?: number | null
	readMode?: "full" | "incremental"
	shouldRestartFullRead?: boolean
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
	skillReview?: InspectionFindingPassCheckpoint["skillReview"]
	leadDecisions?: InspectionFindingPassCheckpoint["leadDecisions"]
	decisions?: InspectionFindingPassCheckpoint["decisions"]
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
	const { inspectionKind, snapshotFiles } = options
	const storedCheckpoint = await checkpointStore.read()
	const preserved: Omit<InspectionCheckpoint, "pass"> = storedCheckpoint ?? { architecture: null, rechecks: null }
	let pass = startFindingPass(
		{ ...options, chargedDollars: Math.max(0, (options.chargedDollars ?? 0) - (preserved.architecture?.dollars ?? 0)) },
		storedCheckpoint?.pass,
	)
	pass.applicableSubjects ??= toInspectionApplicableSubjects(options)
	// Warm the architecture once on a new full scoped read. Legacy runs retain their original call order.
	if (!preserved.architecture && shouldReadArchitectureFirst(options, pass) && !(await options.stopRequested?.())) {
		preserved.architecture = await loadArchitecture(options, pass, checkpointStore, storedCheckpoint)
	}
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
		const { usesNotes, selectedFiles, dependencyFiles, runFinder } = findingInputs(options, pass)
		pass = await findThenReview(
			options,
			{
				sharedArchitecture: preserved.architecture?.read,
				...options,
				stopRequested: options.stopRequested,
				dependencyFiles,
				modelFiles: redactInspectionModelFiles({
					inspectionKind: usesNotes ? "security" : inspectionKind,
					selectionFiles: selectedFiles,
					snapshotFiles,
					repository: options.repository,
				}),
				realNames: readServerNames(snapshotFiles, options.repository),
				snapshotFiles: selectedFiles,
				pass,
				savePass,
			},
			runFinder,
		)
	}

	// Retire duplicate fingerprints with the merged evidence so a resume cannot restore either report twice.
	const { mergedInspectionFindings, comparisons } = await mergePassFindings(options, pass)
	const storedComparisonKeys = new Set(pass.decisions?.filter((row) => row.stage === "comparison").map(comparisonKey))
	const newComparisonDecisions = comparisons.filter((row) => !storedComparisonKeys.has(comparisonKey(row)))
	// retire every duplicate identity alongside the stronger report
	if (mergedInspectionFindings.length < pass.findings.length) {
		const keptFingerprints = new Set(mergedInspectionFindings.map((inspectionFinding) => inspectionFinding.fingerprint))
		const retiredFingerprints = pass.findings
			.map((inspectionFinding) => inspectionFinding.fingerprint)
			.filter((fingerprint) => !keptFingerprints.has(fingerprint))
		preserved.excludedFindingFingerprints = [
			...new Set([...(preserved.excludedFindingFingerprints ?? []), ...retiredFingerprints]),
		]
	}
	// save explanations even when every issue survives and avoid writing them twice on resume
	if (newComparisonDecisions.length || mergedInspectionFindings.length < pass.findings.length) {
		pass = {
			...pass,
			findings: mergedInspectionFindings,
			decisions: [...(pass.decisions ?? []), ...newComparisonDecisions],
		}
		await checkpointStore.write({ ...preserved, pass }, 0)
	}

	// Reuse the saved read or finish the legacy and package path.
	const ending = pass.ending ?? { status: "finished" as const }
	const architecture = await loadArchitecture(options, pass, checkpointStore, { ...preserved, pass })
	// the verified findings, the pass's ending and usage, and the architecture read with its cost
	return {
		skillReview: pass.skillReview,
		leadDecisions: pass.leadDecisions,
		decisions: pass.decisions,
		inspectionFindings: pass.findings,
		passEnding: ending.status,
		usage: pass.usage,
		architecture: architecture.read,
		architectureDollars: architecture.dollars,
	}
}

// the pass's findings with each duplicate merged, and why the other pairs stayed separate. the repository map connects
// the callers of a query in a shared read, which already made the map
async function mergePassFindings(
	{ snapshotFiles, inspectionKind, signal }: FindInspectionFindingsOptions,
	{ findings, leadDecisions }: InspectionFindingPassCheckpoint,
): Promise<{ mergedInspectionFindings: VerifiedInspectionFinding[]; comparisons: InspectionDecision[] }> {
	const snapshotEvidence =
		leadDecisions && hasSeveralQueries(findings)
			? await readSnapshotEvidence({ snapshotFiles, inspectionKind, signal })
			: undefined
	const comparisons: InspectionDecision[] = []
	const mergedInspectionFindings = mergeInspectionEvidence(
		findings,
		comparisons,
		!!leadDecisions,
		snapshotFiles,
		snapshotEvidence?.mapFilesByPath,
	)
	return { mergedInspectionFindings, comparisons }
}

// ignore property order after a checkpoint round trip
function comparisonKey(row: InspectionDecision): string {
	return JSON.stringify([
		row.fingerprint,
		row.filePath,
		row.line,
		row.other?.fingerprint,
		row.other?.filePath,
		row.other?.line,
		row.outcome,
		row.reason,
	])
}

// the stored pass or a fresh pass, under the Budget that the reservation allows
function startFindingPass(
	options: Omit<FindInspectionFindingsOptions, "checkpointStore">,
	storedPass: InspectionFindingPassCheckpoint | undefined,
): InspectionFindingPassCheckpoint {
	const { inspectionKind, reservedCents, context } = options
	const budgetDollars =
		toInspectionFindingPassBudgetCents(
			inspectionKind,
			reservedCents,
			options.pinned?.readEstimateCents,
			options.findingBudgetCents,
		) / 100
	// Retain charges and verified findings while reopening every subject over the new full selection.
	const priorFindingPass =
		options.shouldRestartFullRead && options.readMode === "full" && storedPass
			? {
					...toFreshInspectionFindingPass(budgetDollars),
					subjectIndex: options.readerVersion === 1 ? undefined : 0,
					step: storedPass.step,
					spentDollars: storedPass.spentDollars,
					subjectStartSpentDollars: storedPass.spentDollars,
					usage: storedPass.usage,
					decisions: storedPass.decisions,
					findings: storedPass.findings,
				}
			: storedPass
	const pass: InspectionFindingPassCheckpoint = priorFindingPass ?? {
		...toFreshInspectionFindingPass(budgetDollars),
		subjectIndex: options.readerVersion === 1 ? undefined : 0,
	}
	// keep the policy key and the model that the pass started with
	if (options.scopedReads) {
		pass.usage.policyKey ??= inspectionPolicyKey(inspectionKind)
		pass.usage.inspectionModel ??= currentInspectionModel(inspectionKind)
	}
	// Resume any older checkpoint interrupted before its selection was pinned.
	pass.isIncrementalReadInterrupted = undefined

	// the database charges a turn before the checkpoint uploads. recover the missing spend without a second charge
	const chargedPassDollars = (options.chargedDollars ?? 0) - context.costDollars
	// let the scoped finder list its applicable unread subjects before the recovered spend closes the pass at its Budget
	const closeBeforePlanning = !options.scopedReads || inspectionKind === "upgrades"
	return toBudgetedFindingPass(pass, budgetDollars, chargedPassDollars, closeBeforePlanning)
}

export function finderEvidence(
	findingOptions: Pick<
		FindInspectionFindingsOptions,
		"inspectionKind" | "snapshotFiles" | "scopedReads" | "selectedPaths" | "excerpts"
	>,
): {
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
		[...selectedFiles.keys()].some(isPackageManifestPath)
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

// Avoid changing in-flight and incremental prompt histories.
function shouldReadArchitectureFirst(
	options: FindInspectionFindingsOptions,
	pass: InspectionFindingPassCheckpoint,
): boolean {
	return (
		!!options.scopedReads &&
		options.readMode === "full" &&
		options.inspectionKind !== "upgrades" &&
		// Skip the extra work on an exhausted pass.
		!pass.step &&
		!pass.ending &&
		pass.budgetDollars > 0
	)
}

// Reserve independent funds for verification even after a long pass.
async function loadArchitecture(
	options: FindInspectionFindingsOptions,
	pass: InspectionFindingPassCheckpoint,
	checkpointStore: InspectionCheckpointStore,
	storedCheckpoint: InspectionCheckpoint | null,
): Promise<NonNullable<InspectionCheckpoint["architecture"]>> {
	const ending = pass.ending ?? { status: "finished", riskPlaces: [] }
	const checkpoint: InspectionCheckpoint = { architecture: null, rechecks: null, ...storedCheckpoint, pass }
	let { architecture } = checkpoint
	const { inspectionKind, reservedCents, context, litellmApiKey, treeEntries, snapshotFiles, fieldNotes } = options
	const limitCents = toArchitectureAndCheckLimitCents({
		inspectionKind,
		reservedCents,
		checkpoint,
		contextDollars: context.costDollars,
		chargedDollars: options.chargedDollars,
	})
	if (architecture && architecture.sharedLimitDollars !== limitCents / 100) {
		// Let each finding get its check within what the reservation has left. The field notes read this limit later.
		architecture = { ...architecture, sharedLimitDollars: limitCents / 100 }
		await checkpointStore.write({ ...checkpoint, architecture }, 0)
	}
	if (!architecture) {
		// Keep two thirds of the minimum for checks and guidance. The number of findings never makes this read larger.
		const sharedMinimumCents = Math.min(limitCents, INSPECTION_KINDS[inspectionKind].architectureAndCheckMinimumCents)
		const architectureOptions = {
			inspectionKind,
			litellmApiKey,
			treeEntries: treeEntries.filter((entry) => snapshotFiles.has(entry.path)),
			snapshotFiles,
			fieldNotes,
			repository: options.repository,
			limitCents: Math.floor(sharedMinimumCents / 3),
		}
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
			// Retain verified findings during a provider pause.
			return { architecture: EMPTY_ARCHITECTURE, dollars: 0, isArchitectureIncomplete: true }
		})
		architecture = { read, dollars, isArchitectureIncomplete, sharedLimitDollars: limitCents / 100 }
		await checkpointStore.write({ ...checkpoint, architecture }, dollars)
	}

	return architecture
}

function findingInputs(options: FindInspectionFindingsOptions, pass: InspectionFindingPassCheckpoint) {
	const usesNotes = options.useFileNotes && !pass.sessions
	const { files: selectedFiles, dependencyFiles } = usesNotes
		? { files: options.snapshotFiles, dependencyFiles: undefined }
		: finderEvidence(options)
	return {
		usesNotes,
		selectedFiles,
		dependencyFiles,
		runFinder: usesNotes ? inspectFileLeads : INSPECTION_FINDERS[options.inspectionKind],
	}
}
