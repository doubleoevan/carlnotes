// the CarlNotes dogfood eval: one Performance pass over the pinned CarlNotes commit, scored against its pinned sites.
// --plan checks the fixture and the static candidates and makes no model call
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { collectPerformanceCandidates } from "@carlnotes/pipeline/inspections/performanceCandidates"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { readGitState, saveEvalResult } from "../evalHarness"
import { CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT, loadCarlNotesFixture, scoreCarlNotesFixture } from "./carlNotesFixture"
import { evaluationSpend, recordEvalSpend } from "./inspectionEvalSpend"
import { runFixtureInspectionFindingPass } from "./inspectionFixtures"

/**
 * Runs the dogfood eval. Returns exit code 0 if the eval meets the bar or only the plan was asked for.
 */
export async function runCarlNotesDogfoodEval(isPlanOnly: boolean): Promise<number> {
	const startedAt = performance.now()
	const carlNotesFixture = await loadCarlNotesFixture()
	const fixtureScore = scoreCarlNotesFixture(carlNotesFixture)
	const { candidates: sourceCandidates } = await readSnapshotSource({
		snapshotFiles: carlNotesFixture.snapshotFiles,
		inspectionKind: "performance",
	})
	const inspectionFindingCandidates = collectPerformanceCandidates({ sourceCandidates })
	console.log({
		inspectedCommit: CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT,
		files: carlNotesFixture.snapshotFiles.size,
		missingPaths: fixtureScore.missingPaths,
		aiCalls: inspectionFindingCandidates.get("aiCalls")?.length,
		capacityAndDeploys: inspectionFindingCandidates.get("capacityAndDeploys")?.length,
	})
	// reject incomplete fixture coverage
	if (
		fixtureScore.missingPaths.length ||
		!inspectionFindingCandidates.has("aiCalls") ||
		!inspectionFindingCandidates.has("capacityAndDeploys")
	) {
		throw new Error("Incomplete dogfood evidence")
	}
	// stop after validation for a plan-only run
	if (isPlanOnly) {
		return 0
	}

	// keep the dogfood result apart from the synthetic score. store locations and model attempts, never code or prompts
	const modelAttemptsById = new Map<string, InspectionModelAttempt>()
	const findingPass = await withInspectionCalls(
		"carlnotes-dogfood",
		"finder",
		() => runFixtureInspectionFindingPass(carlNotesFixture),
		async (modelAttempt, pendingCents) => {
			await recordEvalSpend(modelAttempt, pendingCents)
			modelAttemptsById.set(modelAttempt.id, modelAttempt)
		},
	)
	// score the findings and total recorded costs
	const dogfoodScore = scoreCarlNotesFixture(carlNotesFixture, findingPass)
	const modelAttempts = [...modelAttemptsById.values()]
	const costDollars = modelAttempts.reduce(
		(totalCostDollars, modelAttempt) => totalCostDollars + (modelAttempt.costDollars ?? 0),
		0,
	)
	// require a passing score and model attempts that each have a cost and add up to the pass's cost
	const { refused, refusals } = evaluationSpend()
	const isBarMet =
		!refused &&
		dogfoodScore.isBarMet &&
		!!modelAttempts.length &&
		modelAttempts.every((modelAttempt) => modelAttempt.costDollars !== null) &&
		Math.abs(costDollars - findingPass.costDollars) < 0.000001
	const dogfoodResult = {
		...dogfoodScore,
		isBarMet,
		refusals,
		inspectedCommit: CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT,
		treeHash: carlNotesFixture.commitSha,
		durationSeconds: Math.round((performance.now() - startedAt) / 1000),
		costDollars,
		coverage: [...findingPass.coveredPathsBySubject].map(([subject, coveredPaths]) => ({
			subject,
			files: coveredPaths.size,
		})),
		unfinishedSubjects: findingPass.unfinishedSubjects,
		passEnding: findingPass.passEnding,
		models: [
			...new Set(
				modelAttempts.map((modelAttempt) =>
					[modelAttempt.modelId ?? modelAttempt.alias, modelAttempt.effort].join("/"),
				),
			),
		],
	}
	console.log(dogfoodResult)
	await saveEvalResult({
		name: "inspection-findings-carlnotes",
		...readGitState(),
		ranOn: new Date().toISOString().slice(0, 10),
		writerModelIds: dogfoodResult.models,
		graderModelId: "pinned-sites",
		runCount: 1,
		passedRunCount: Number(isBarMet),
		isBarMet,
		costDollars,
		fixtureReports: [dogfoodResult],
	})
	return isBarMet ? 0 : 1
}
