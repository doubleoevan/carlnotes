// Compare a model's read on another model's baseline with its read on its own baseline. The first read has to find
// every planted issue that the second read finds, and it has to keep every finding of its baseline.
import { renameSync, writeFileSync } from "node:fs"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { evaluateFixture, type FixturePredecessor, preparePredecessor } from "./evaluateInspectionFixture"
import { canUseFileNotes, fixtureReadPlan, isFixtureReadComplete, type PredecessorEdit } from "./inspectionEvalPolicy"
import { evalRound, evaluationSpend, withReleaseLedger } from "./inspectionEvalSpend"
import { type InspectionFixture, loadNamedFixture } from "./inspectionFixtures"
import { pairedFixtureNames } from "./releasePlans"
import { runTechStackEval } from "./techStackEval"
import { readStackFixture } from "./techStackFixtures"

// the model that reads the baseline, and the model that the owner saves after that
type ModelSwitch = { baselineInspectionModel: InspectionModel; inspectionModel: InspectionModel }
export const MODEL_SWITCHES: ModelSwitch[] = [
	{ baselineInspectionModel: "anthropicStandard", inspectionModel: "anthropicPremium" },
	{ baselineInspectionModel: "anthropicPremium", inspectionModel: "anthropicStandard" },
	{ baselineInspectionModel: "anthropicStandard", inspectionModel: "openaiPremium" },
]

// leave out Security's fixture, because Security reads on Opus alone
export const MODEL_SWITCH_FIXTURE_NAMES = pairedFixtureNames.filter((fixtureName) => fixtureName !== "security-portal")

// The edits that replace the own edits of these three fixtures. Each edit changes a file beside the planted issues,
// because a read looks again only at issues in a changed file or beside a changed file.
const MODEL_SWITCH_PREDECESSOR_EDITS: Record<string, PredecessorEdit> = {
	"inventory-service": ["app/db.py", "pool_size=10", "pool_size=5"],
	"orders-api": ["src/db.ts", "max: 10", "max: 5"],
	"worker-deploys": ["src/run.js", "startRender,fast,slow}", "startRender,fast}"],
}
const MAX_FIXTURES_AT_ONCE = 4

/** An incremental read's found issues, the baseline findings that the read closed, and the read's cost. */
export type IncrementalReadResult = {
	foundPlantedFindings: string[]
	lostInspectionFindings: string[]
	isReadComplete: boolean
	costDollars: number
}

/** One fixture's comparison for one change of the model. */
export type ModelSwitchResult = ModelSwitch & {
	fixtureName: string
	readMode: "incremental"
	foundPlantedFindings: string[]
	// the planted issues that only the read on the model's own baseline found
	missedPlantedFindings: string[]
	lostInspectionFindings: string[]
	isComparisonComplete: boolean
	isComparisonPassed: boolean
	// the costs of the read after the change and of the read on the model's own baseline, without the baselines' reads
	switchedReadCostDollars: number
	ownBaselineReadCostDollars: number
}

/**
 * Compares a model's read on another model's baseline with the same model's read on its own baseline.
 */
export function compareIncrementalReads({
	switchedRead,
	ownBaselineRead,
}: {
	switchedRead: IncrementalReadResult
	ownBaselineRead: IncrementalReadResult
}): Omit<ModelSwitchResult, keyof ModelSwitch | "fixtureName" | "readMode"> {
	const missedPlantedFindings = ownBaselineRead.foundPlantedFindings.filter(
		(plantedFinding) => !switchedRead.foundPlantedFindings.includes(plantedFinding),
	)
	const isComparisonComplete = switchedRead.isReadComplete && ownBaselineRead.isReadComplete
	return {
		foundPlantedFindings: switchedRead.foundPlantedFindings,
		missedPlantedFindings,
		lostInspectionFindings: switchedRead.lostInspectionFindings,
		isComparisonComplete,
		isComparisonPassed:
			isComparisonComplete && !missedPlantedFindings.length && !switchedRead.lostInspectionFindings.length,
		switchedReadCostDollars: switchedRead.costDollars,
		ownBaselineReadCostDollars: ownBaselineRead.costDollars,
	}
}

/**
 * Scores each change of the model by itself. A change is not finished while one of its fixtures is missing or
 * unfinished.
 */
export function scoreModelSwitches(modelSwitchResults: ModelSwitchResult[]): {
	baselineInspectionModel: InspectionModel
	inspectionModel: InspectionModel
	readMode: "incremental"
	foundPlantedFindingCount: number
	missedPlantedFindingCount: number
	lostInspectionFindingCount: number
	costDollars: number
	switchOutcome: "passed" | "failed" | "not finished"
}[] {
	return MODEL_SWITCHES.map((modelSwitch) => {
		const fixtureResults = modelSwitchResults.filter((modelSwitchResult) =>
			isSameModelSwitch(modelSwitchResult, modelSwitch),
		)
		const isModelSwitchFinished =
			fixtureResults.length === MODEL_SWITCH_FIXTURE_NAMES.length &&
			fixtureResults.every(({ isComparisonComplete }) => isComparisonComplete)
		const finishedSwitchOutcome = fixtureResults.every(({ isComparisonPassed }) => isComparisonPassed)
			? "passed"
			: "failed"
		return {
			...modelSwitch,
			readMode: "incremental",
			foundPlantedFindingCount: fixtureResults.flatMap(({ foundPlantedFindings }) => foundPlantedFindings).length,
			missedPlantedFindingCount: fixtureResults.flatMap(({ missedPlantedFindings }) => missedPlantedFindings).length,
			lostInspectionFindingCount: fixtureResults.flatMap(({ lostInspectionFindings }) => lostInspectionFindings).length,
			costDollars: fixtureResults.reduce(
				(totalDollars, { switchedReadCostDollars }) => totalDollars + switchedReadCostDollars,
				0,
			),
			switchOutcome: isModelSwitchFinished ? finishedSwitchOutcome : "not finished",
		}
	})
}

function isSameModelSwitch(firstModelSwitch: ModelSwitch, secondModelSwitch: ModelSwitch): boolean {
	return (
		firstModelSwitch.baselineInspectionModel === secondModelSwitch.baselineInspectionModel &&
		firstModelSwitch.inspectionModel === secondModelSwitch.inspectionModel
	)
}

/**
 * Prints the plan, or runs every comparison on the spend record that INSPECTION_EVAL_LEDGER names. A second run on the
 * same record reads only what the first run did not finish.
 */
export async function runModelSwitchEval(isPlanOnly: boolean): Promise<number> {
	if (isPlanOnly) {
		console.table(await planModelSwitches())
		return 0
	}

	// require a spend record, because a paid run counts every call against one limit
	const spendRecordPath = Bun.env.INSPECTION_EVAL_LEDGER
	if (!spendRecordPath) {
		throw new Error("Set INSPECTION_EVAL_LEDGER to the spend record of this change")
	}
	return withReleaseLedger(spendRecordPath, () => measureModelSwitches(`${spendRecordPath}.model-switch.json`))
}

/**
 * Returns each read after a change of the model with the count of files that it selects. It makes no model call.
 */
export async function planModelSwitches(): Promise<
	(ModelSwitch & {
		fixtureName: string
		inspectionKind: InspectionKind
		readMode: string
		selectedFileCount: number
		fileCount: number
		// the count of planted issues in the selected files
		selectedPlantedFindingCount: number
		finderKind: "file notes" | "ordinary"
	})[]
> {
	// plan each fixture once, because an edit selects the same files on every model
	const plannedFixtureReads = await Promise.all(
		MODEL_SWITCH_FIXTURE_NAMES.map(async (fixtureName) => {
			const { inspectionKind, snapshotFiles, plantedFindings } =
				fixtureName === "tech-stack"
					? {
							inspectionKind: "upgrades" as const,
							snapshotFiles: new Map(Object.entries((await readStackFixture(fixtureName)).files)),
							plantedFindings: [],
						}
					: toFixtureInput(await loadNamedFixture(fixtureName))
			const predecessorEdit = MODEL_SWITCH_PREDECESSOR_EDITS[fixtureName]
			const { decision } = await fixtureReadPlan(fixtureName, snapshotFiles, inspectionKind, predecessorEdit)
			return {
				fixtureName,
				inspectionKind,
				readMode: decision.mode,
				selectedFileCount: decision.paths.length,
				fileCount: snapshotFiles.size,
				selectedPlantedFindingCount: plantedFindings.filter(({ filePath }) => decision.paths.includes(filePath)).length,
			}
		}),
	)
	return MODEL_SWITCHES.flatMap((modelSwitch) =>
		plannedFixtureReads.map((plannedFixtureRead) => ({
			...modelSwitch,
			...plannedFixtureRead,
			finderKind: canUseFileNotes(modelSwitch.inspectionModel, modelSwitch.baselineInspectionModel)
				? ("file notes" as const)
				: ("ordinary" as const),
		})),
	)
}

function toFixtureInput({ labels, snapshotFiles }: InspectionFixture): {
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	plantedFindings: InspectionFixture["labels"]["plantedFindings"]
} {
	const { inspectionKind = "performance", plantedFindings } = labels
	return { inspectionKind, snapshotFiles, plantedFindings }
}

/**
 * Runs the comparisons that no earlier run on this spend record finished, and saves each comparison at its end.
 * Returns 0 if every change of the model passed, and 1 if not.
 */
export async function measureModelSwitches(
	resultsPath: string,
	fixtureNames: readonly string[] = MODEL_SWITCH_FIXTURE_NAMES,
): Promise<number> {
	const savedResultsFile = Bun.file(resultsPath)
	const modelSwitchResults: ModelSwitchResult[] = (await savedResultsFile.exists())
		? (await savedResultsFile.json()).results.filter(
				({ isComparisonComplete }: ModelSwitchResult) => isComparisonComplete,
			)
		: []
	await runWithConcurrency([...fixtureNames], MAX_FIXTURES_AT_ONCE, async (fixtureName) => {
		const readFixture = await toFixtureReader(fixtureName)
		for (const modelSwitch of MODEL_SWITCHES) {
			// skip a finished comparison, and start no read after the spend limit refused a call
			const hasFinishedResult = modelSwitchResults.some(
				(modelSwitchResult) =>
					modelSwitchResult.fixtureName === fixtureName && isSameModelSwitch(modelSwitchResult, modelSwitch),
			)
			if (hasFinishedResult || evaluationSpend().refused) {
				continue
			}
			modelSwitchResults.push(await measureModelSwitch({ fixtureName, modelSwitch, readFixture }))
			saveModelSwitchResults(resultsPath, modelSwitchResults)
		}
	})

	// pass only if every change of the model passed and the limit stopped nothing
	const modelSwitchScores = scoreModelSwitches(modelSwitchResults)
	console.table(modelSwitchScores)
	const { refused, microdollars } = evaluationSpend()
	console.log("Spent", (microdollars / 1_000_000).toFixed(2), refused ? "The limit stopped the run" : "")
	return !refused && modelSwitchScores.every(({ switchOutcome }) => switchOutcome === "passed") ? 0 : 1
}

type FixtureReader = (modelSwitch: ModelSwitch) => Promise<IncrementalReadResult>
type FixtureReadInput = { fixtureName: string; modelSwitch: ModelSwitch; readFixture: FixtureReader }
const UNFINISHED_READ: IncrementalReadResult = {
	foundPlantedFindings: [],
	lostInspectionFindings: [],
	isReadComplete: false,
	costDollars: 0,
}

// read a fixture after the change and on the model's own baseline. a read that throws an error leaves the comparison
// unfinished
async function measureModelSwitch(fixtureReadInput: FixtureReadInput): Promise<ModelSwitchResult> {
	const { fixtureName, modelSwitch } = fixtureReadInput
	const { baselineInspectionModel, inspectionModel } = modelSwitch
	const switchedRead = await tryFixtureRead(fixtureReadInput)
	// pay for the second read only if the first read finished, because the comparison needs both reads
	const ownBaselineRead = switchedRead.isReadComplete
		? await tryFixtureRead({
				...fixtureReadInput,
				modelSwitch: { baselineInspectionModel: inspectionModel, inspectionModel },
			})
		: UNFINISHED_READ
	const readComparison = compareIncrementalReads({ switchedRead, ownBaselineRead })
	console.log(fixtureName, baselineInspectionModel, "to", inspectionModel, JSON.stringify(readComparison))
	return { fixtureName, readMode: "incremental", ...modelSwitch, ...readComparison }
}

async function tryFixtureRead({
	fixtureName,
	modelSwitch,
	readFixture,
}: FixtureReadInput): Promise<IncrementalReadResult> {
	const suiteName = [
		"model-switch",
		fixtureName,
		modelSwitch.baselineInspectionModel,
		modelSwitch.inspectionModel,
	].join("/")
	try {
		const incrementalRead = await evalRound.run({ suite: suiteName, round: 1 }, () => readFixture(modelSwitch))
		return { ...incrementalRead, isReadComplete: incrementalRead.isReadComplete && !evaluationSpend().refused }
	} catch (error) {
		// print the error's name alone, because its message can hold a provider's response
		console.error("Unfinished", suiteName, error instanceof Error ? error.name : "Unknown error")
		return UNFINISHED_READ
	}
}

// read a fixture for the comparisons. Tech Stack reads a baseline again before each read, and every other fixture reads
// each baseline once
async function toFixtureReader(fixtureName: string): Promise<FixtureReader> {
	if (fixtureName === "tech-stack") {
		return async ({ baselineInspectionModel, inspectionModel }) => {
			const { report: techStackReport } = await runTechStackEval(inspectionModel, "incremental", fixtureName, {
				baselineInspectionModel,
			})
			return {
				foundPlantedFindings: techStackReport.foundPlantedPaths,
				lostInspectionFindings: techStackReport.lostInspectionFindings,
				isReadComplete: isFixtureReadComplete(techStackReport),
				costDollars: techStackReport.receiptDollars,
			}
		}
	}

	// load the fixture, and plan the incremental read after its edit
	const inspectionFixture = await loadNamedFixture(fixtureName)
	const { inspectionKind, snapshotFiles } = toFixtureInput(inspectionFixture)
	const pairedRead = await fixtureReadPlan(
		fixtureName,
		snapshotFiles,
		inspectionKind,
		MODEL_SWITCH_PREDECESSOR_EDITS[fixtureName],
	)
	const fixtureRun = { fixture: inspectionFixture, fixtureName, inspectionKind, pair: pairedRead }
	const baselineReadsByModel = new Map<InspectionModel, Promise<FixturePredecessor>>()
	return async ({ baselineInspectionModel, inspectionModel }) => {
		// read each baseline at the first comparison that needs the baseline
		const baselineRead =
			baselineReadsByModel.get(baselineInspectionModel) ??
			preparePredecessor({
				...fixtureRun,
				inspectionModel: baselineInspectionModel,
				shouldUseFileNotes: canUseFileNotes(baselineInspectionModel),
			})
		baselineReadsByModel.set(baselineInspectionModel, baselineRead)

		// copy the baseline, because a read adds its own file notes to its baseline
		const fixtureReport = await evaluateFixture(
			{ ...fixtureRun, inspectionModel, shouldUseFileNotes: canUseFileNotes(inspectionModel, baselineInspectionModel) },
			baselineRead.then((fixturePredecessor) => structuredClone(fixturePredecessor)),
		)
		return {
			foundPlantedFindings: fixtureReport.foundSymbols,
			lostInspectionFindings: fixtureReport.lostInspectionFindings,
			isReadComplete: isFixtureReadComplete(fixtureReport) && fixtureReport.changedPathRead !== false,
			costDollars: fixtureReport.receiptDollars,
		}
	}
}

// write without waiting, because two fixtures can finish at the same moment and share the temporary file
function saveModelSwitchResults(resultsPath: string, modelSwitchResults: ModelSwitchResult[]): void {
	const modelSwitchReport = {
		...evaluationSpend(),
		scores: scoreModelSwitches(modelSwitchResults),
		results: modelSwitchResults,
	}
	writeFileSync(`${resultsPath}.tmp`, JSON.stringify(modelSwitchReport, null, 2))
	renameSync(`${resultsPath}.tmp`, resultsPath)
}
