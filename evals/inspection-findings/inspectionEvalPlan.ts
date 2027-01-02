import { type InspectionKind, type InspectionModel, inspectionEvalModels } from "@carlnotes/contracts/enums"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { evalFlags } from "../evalHarness"
import { runCarlNotesDogfoodEval } from "./carlNotesDogfoodEval"
import { runDecisionGate } from "./decisionRelease"
import type { evaluateFixture } from "./evaluateInspectionFixture"
import { fixtureReadPlan, isGoSuite, toInspectionEvalSuite } from "./inspectionEvalPolicy"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	GO_FIXTURE_NAMES,
	loadNamedFixture,
	PERFORMANCE_CONTROL_FIXTURE_NAMES,
	refuseRepositoryRequests,
} from "./inspectionFixtures"
import { runReliabilityGate } from "./inspectionReliability"
import { runOpusRelease } from "./opusRelease"
import { checkInventoryCandidates } from "./pythonCandidates"
import { runRelease } from "./pythonRelease"
import { RELEASE_PLAN_NAMES } from "./releasePlans"
import { readStackFixture } from "./techStackFixtures"

// Read model and suite flags before reserving any calls.
function evalSelection(): Selection {
	// Pin each comparison to the same bundled prompts.
	delete Bun.env.LANGFUSE_PUBLIC_KEY
	delete Bun.env.LANGFUSE_SECRET_KEY
	// the platform model that --inspection-model names, which the Performance, Quality, and Tech Stack passes run on. with
	// no flag each kind runs on the default model that DEFAULT_INSPECTION_MODEL names
	const inspectionModelFlag = evalFlags["inspection-model"]
	if (inspectionModelFlag !== undefined && !inspectionEvalModels.includes(inspectionModelFlag as InspectionModel)) {
		throw new Error(`--inspection-model must be one of ${inspectionEvalModels.join(", ")}, not ${inspectionModelFlag}`)
	}
	const boundInspectionModel = inspectionModelFlag as InspectionModel | undefined
	const measuredInspectionModel = boundInspectionModel ?? defaultInspectionModel()
	// Validate the requested read before starting any paid work.
	const requestedReadMode = evalFlags["read-mode"] ?? "full"
	if (requestedReadMode !== "full" && requestedReadMode !== "incremental") {
		throw new Error("Expected full or incremental")
	}
	const readMode: "full" | "incremental" = requestedReadMode

	const requestedSuite = evalFlags.suite
	const preview = Bun.argv.includes("--plan") || !!evalFlags["dry-run"]
	return { requestedSuite, readMode, boundInspectionModel, measuredInspectionModel, preview }
}

type Selection = {
	requestedSuite: string | undefined
	readMode: "full" | "incremental"
	boundInspectionModel: InspectionModel | undefined
	measuredInspectionModel: InspectionModel
	preview: boolean
}
type Fixtures = { fixtureRuns: Parameters<typeof evaluateFixture>[0][]; fixtureNames: string[] }

// Exit after standalone suites so they never fall through to the general run.
async function runStandaloneSuite({
	requestedSuite,
	boundInspectionModel,
	measuredInspectionModel,
	readMode,
	preview,
}: Selection): Promise<void> {
	const releasePlanName = RELEASE_PLAN_NAMES.find((planName) => planName === requestedSuite)
	if (evalFlags["rerun-failed"] && !releasePlanName) {
		throw new Error(`--rerun-failed requires --suite ${RELEASE_PLAN_NAMES.join(" or --suite ")}`)
	}
	// Keep the skills comparison isolated from every other release suite.
	if (requestedSuite === "skills") {
		const { runSkills } = await import("./skillsEval")
		process.exit(await runSkills(preview))
	}
	// compare the read after a change of the model with the model's read on its own baseline
	if (requestedSuite === "model-switch") {
		const { runModelSwitchEval } = await import("./modelSwitchEval")
		process.exit(await runModelSwitchEval(preview))
	}
	// check fresh Opus calls against the frozen fixture revisions
	if (requestedSuite === "opus-release") {
		process.exit(await runOpusRelease(preview, measuredInspectionModel))
	}
	// Measure the worker sample and then the full release gate on one spend record.
	if (requestedSuite === "guidance-release") {
		process.exit(await runDecisionGate(preview, measuredInspectionModel))
	}
	// Run the reliability checks only on local fixture trees.
	if (requestedSuite === "python-reliability" || requestedSuite === "worker-reliability") {
		process.exit(await runReliabilityGate(preview, boundInspectionModel, requestedSuite === "worker-reliability"))
	}
	// Run one release plan's suites in the plan's order on one spend record.
	if (releasePlanName) {
		process.exit(await runRelease(releasePlanName, preview, boundInspectionModel, !!evalFlags["rerun-failed"]))
	}
	// Exercise the two Security decisions without a repository discovery pass.
	if (requestedSuite === "security-proof") {
		if (readMode !== "full") {
			throw new Error("Security proof fixtures run full reads only")
		}

		if (preview) {
			process.exit(0)
		}
		// Load the paid runner only after the preview exit.
		const { runProofSuite } = await import("./securityProofEval")
		process.exit(await runProofSuite())
	}
}

async function selectFixtures({ requestedSuite, readMode, boundInspectionModel }: Selection): Promise<Fixtures> {
	const SUITE_NAMES = [
		"python-upgrades",
		"performance",
		"quality",
		"security",
		"worker-deploys",
		"model-calls",
		"upgrades",
	]
	const GO_SUITE_NAMES = [...GO_FIXTURE_NAMES, "tech-stack-go"].map(toInspectionEvalSuite)
	if (requestedSuite && ![...SUITE_NAMES, ...GO_SUITE_NAMES].includes(requestedSuite)) {
		throw new Error("Unexpected suite")
	}
	// Reject independent language fixtures that have no predecessor.
	if (
		readMode === "incremental" &&
		requestedSuite &&
		(isGoSuite(requestedSuite) || requestedSuite === "python-upgrades")
	) {
		throw new Error("The independent language suites run full reads only")
	}

	// the fixtures in run order, each with the kind and model its calls run as. Security keeps its one allowed model
	const FIXTURE_NAMES = [
		...BASELINE_PERFORMANCE_FIXTURE_NAMES,
		...PERFORMANCE_CONTROL_FIXTURE_NAMES,
		"quality-store",
		"security-portal",
		...(readMode === "full" ? GO_FIXTURE_NAMES : []),
	]
	const fixtureRuns = await Promise.all(
		FIXTURE_NAMES.filter(
			(selectedFixtureName) => !requestedSuite || toInspectionEvalSuite(selectedFixtureName) === requestedSuite,
		).map(async (fixtureName) => {
			const fixture = await loadNamedFixture(fixtureName)
			if (fixtureName === "inventory-service") {
				await checkInventoryCandidates(fixture)
			}
			const inspectionKind: InspectionKind = fixture.labels.inspectionKind ?? "performance"
			const inspectionModel = inspectionKind === "security" ? SECURITY_INSPECTION_MODEL : boundInspectionModel
			// Bind the predecessor to the same model and selection.
			const pairedRead =
				readMode === "incremental"
					? await fixtureReadPlan(fixtureName, fixture.snapshotFiles, inspectionKind)
					: undefined
			return { fixtureName, fixture, inspectionKind, inspectionModel, pair: pairedRead }
		}),
	)

	return { fixtureRuns, fixtureNames: FIXTURE_NAMES }
}

async function printPreview(
	{ requestedSuite, readMode, measuredInspectionModel, boundInspectionModel, preview }: Selection,
	fixtureRuns: Fixtures["fixtureRuns"],
): Promise<void> {
	// Verify the frozen Python evidence in either offline mode.
	if (preview && readMode === "full" && (!requestedSuite || requestedSuite === "python-upgrades")) {
		const pythonTechStackFixture = await readStackFixture("tech-stack-python")
		console.log(
			"python-upgrades",
			measuredInspectionModel,
			Object.keys(pythonTechStackFixture.files).length,
			pythonTechStackFixture.planted.length,
		)
	}

	// a dry run lists each pass and the model it binds, and makes no call
	if (evalFlags["dry-run"]) {
		const packagePlan =
			readMode === "incremental" && (!requestedSuite || requestedSuite === "upgrades")
				? await fixtureReadPlan(
						"tech-stack",
						new Map(Object.entries((await Bun.file(new URL("./tech-stack.json", import.meta.url)).json()).files)),
						"upgrades",
					)
				: undefined
		console.table([
			...fixtureRuns.map(({ fixtureName, inspectionKind, inspectionModel, fixture, pair: pairedRead }) => ({
				fixtureName,
				readMode,
				selected: pairedRead?.decision.paths.length ?? fixture.snapshotFiles.size,
				inspectionKind,
				inspectionModel: inspectionModel ?? measuredInspectionModel,
			})),
			...(!requestedSuite || requestedSuite === "upgrades"
				? [
						{
							fixtureName: "tech-stack",
							selected: packagePlan?.decision.paths.length,
							readMode,
							inspectionKind: "upgrades",
							inspectionModel: measuredInspectionModel,
						},
					]
				: []),
			...(readMode === "full" && (!requestedSuite || requestedSuite === "go-upgrades")
				? [
						{
							fixtureName: "tech-stack-go",
							readMode,
							inspectionKind: "upgrades",
							inspectionModel: measuredInspectionModel,
						},
					]
				: []),
		])
		process.exit(0)
	}
}

// Select and verify local fixtures before starting a paid evaluation.
export async function inspectionEvalPlan(): Promise<Selection & Fixtures> {
	const selection = evalSelection()
	refuseRepositoryRequests()
	await runStandaloneSuite(selection)
	const { fixtureRuns, fixtureNames } = await selectFixtures(selection)
	await printPreview(selection, fixtureRuns)
	// --plan exercises locked selection and grading inputs without starting any paid suite.
	const isPlanOnly = Bun.argv.includes("--plan")
	if (Bun.argv.includes("--dogfood-carlnotes")) {
		process.exit(await runCarlNotesDogfoodEval(isPlanOnly))
	}

	// --plan prints each fixture's commit, file count, and planted findings, and makes no call
	if (isPlanOnly) {
		for (const { fixtureName, fixture } of fixtureRuns) {
			console.log(fixtureName, fixture.commitSha, fixture.snapshotFiles.size, fixture.labels.plantedFindings.length)
		}
		process.exit(0)
	}

	return { ...selection, fixtureRuns, fixtureNames }
}
