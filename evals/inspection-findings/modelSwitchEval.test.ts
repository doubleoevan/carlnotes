import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { listLostInspectionFindings } from "./evaluateInspectionFixture"
import * as inspectionEvalSpend from "./inspectionEvalSpend"
import { refuseRequests, toTestInspectionFinding } from "./inspectionEvalTestFixtures"
import { loadNamedFixture } from "./inspectionFixtures"
import {
	compareIncrementalReads,
	type IncrementalReadResult,
	MODEL_SWITCH_FIXTURE_NAMES,
	MODEL_SWITCHES,
	type ModelSwitchResult,
	measureModelSwitches,
	planModelSwitches,
	runModelSwitchEval,
	scoreModelSwitches,
} from "./modelSwitchEval"
import { stubFixtureModel } from "./modelSwitchTestFixtures"

// a whole comparison takes about half a second on a laptop, and a CI machine needs up to four times as long
const COMPARISON_TIMEOUT_MS = 30_000
const FINISHED_READ: IncrementalReadResult = {
	foundPlantedFindings: ["src/orders.ts listOrders"],
	lostInspectionFindings: [],
	isReadComplete: true,
	costDollars: 1,
}

let resultsFolder: string
let restoreEnvSettings: () => void

// name a proxy that no request can reach, and unset the spend record of a paid run
beforeEach(async () => {
	resultsFolder = await mkdtemp(join(tmpdir(), "model-switch-"))
	restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY", "INSPECTION_EVAL_LEDGER"])
	Bun.env.LITELLM_BASE_URL = "http://proxy.invalid"
	Bun.env.LITELLM_MASTER_KEY = "test"
	delete Bun.env.INSPECTION_EVAL_LEDGER
	// save no charge, and leave the scores out of the test's own output
	spyOn(inspectionEvalSpend, "recordEvalSpend").mockResolvedValue(undefined)
	spyOn(console, "log").mockImplementation(() => undefined)
	spyOn(console, "table").mockImplementation(() => undefined)
})

afterEach(async () => {
	restoreEnvSettings()
	mock.restore()
	await rm(resultsFolder, { recursive: true, force: true })
})

async function readModelSwitchResults(resultsPath: string): Promise<ModelSwitchResult[]> {
	return (await Bun.file(resultsPath).json()).results
}

test(
	"each model finds on the other model's baseline what it finds on its own, and keeps every finding",
	async () => {
		const { labels } = await loadNamedFixture("worker-deploys")
		const plantedSymbols = labels.plantedFindings.map(({ filePath, symbolName }) => `${filePath} ${symbolName}`)
		const requestedAiModelAliases = await stubFixtureModel("worker-deploys")
		const resultsPath = join(resultsFolder, "results.json")

		// expect 1, because one fixture alone never passes a change of the model
		expect(await measureModelSwitches(resultsPath, ["worker-deploys"])).toBe(1)
		const modelSwitchResults = await readModelSwitchResults(resultsPath)
		expect(
			modelSwitchResults.map(({ baselineInspectionModel, inspectionModel }) => ({
				baselineInspectionModel,
				inspectionModel,
			})),
		).toEqual(MODEL_SWITCHES)
		for (const modelSwitchResult of modelSwitchResults) {
			expect(modelSwitchResult).toMatchObject({
				isComparisonComplete: true,
				isComparisonPassed: true,
				missedPlantedFindings: [],
				lostInspectionFindings: [],
			})
			expect(modelSwitchResult.foundPlantedFindings.toSorted()).toEqual(plantedSymbols.toSorted())
		}

		// expect one request for the shared Opus baseline and one for the read of the changed file on Opus
		expect(
			requestedAiModelAliases.filter((aiModelAlias) => aiModelAlias === "health-inspection-standard-full"),
		).toHaveLength(2)

		// run the comparisons again, and expect no new request
		const requestCount = requestedAiModelAliases.length
		await measureModelSwitches(resultsPath, ["worker-deploys"])
		expect(requestedAiModelAliases).toHaveLength(requestCount)
		expect(await readModelSwitchResults(resultsPath)).toEqual(modelSwitchResults)
	},
	COMPARISON_TIMEOUT_MS,
)

test(
	"a change of the model fails if the new model closes a finding of the baseline",
	async () => {
		// name an issue in a file that the changed file imports, because the read checks that file's issues again
		const scriptedFix = { filePath: "src/jobs.js", focusLine: 6, changedText: "startRender,fast,slow}" }
		await stubFixtureModel("worker-deploys", scriptedFix)
		const resultsPath = join(resultsFolder, "results.json")
		await measureModelSwitches(resultsPath, ["worker-deploys"])
		for (const modelSwitchResult of await readModelSwitchResults(resultsPath)) {
			expect(modelSwitchResult).toMatchObject({
				isComparisonComplete: true,
				isComparisonPassed: false,
				lostInspectionFindings: ["src/jobs.js runArchive unwatchedQueue"],
			})
		}
	},
	COMPARISON_TIMEOUT_MS,
)

test("a comparison fails on a missed issue and on a lost finding, and an unfinished read never passes", () => {
	expect(compareIncrementalReads({ switchedRead: FINISHED_READ, ownBaselineRead: FINISHED_READ })).toMatchObject({
		isComparisonComplete: true,
		isComparisonPassed: true,
	})
	expect(
		compareIncrementalReads({
			switchedRead: { ...FINISHED_READ, foundPlantedFindings: [] },
			ownBaselineRead: FINISHED_READ,
		}),
	).toMatchObject({
		missedPlantedFindings: ["src/orders.ts listOrders"],
		isComparisonPassed: false,
	})
	expect(
		compareIncrementalReads({
			switchedRead: { ...FINISHED_READ, lostInspectionFindings: ["src/pay.ts pay"] },
			ownBaselineRead: FINISHED_READ,
		}).isComparisonPassed,
	).toBe(false)

	// an issue that only the read after the change finds counts as no miss
	expect(
		compareIncrementalReads({
			switchedRead: FINISHED_READ,
			ownBaselineRead: { ...FINISHED_READ, foundPlantedFindings: [] },
		}).isComparisonPassed,
	).toBe(true)

	// expect no pass while one of the two reads is unfinished
	const unfinishedRead = { ...FINISHED_READ, isReadComplete: false }
	expect(compareIncrementalReads({ switchedRead: unfinishedRead, ownBaselineRead: FINISHED_READ })).toMatchObject({
		isComparisonComplete: false,
		isComparisonPassed: false,
	})
	expect(compareIncrementalReads({ switchedRead: FINISHED_READ, ownBaselineRead: unfinishedRead })).toMatchObject({
		isComparisonComplete: false,
		isComparisonPassed: false,
	})
})

test("each change of the model passes or fails by itself, with its models, its mode and its cost", () => {
	const passedResults = MODEL_SWITCHES.flatMap((modelSwitch) =>
		MODEL_SWITCH_FIXTURE_NAMES.map((fixtureName) => ({
			fixtureName,
			readMode: "incremental" as const,
			...modelSwitch,
			...compareIncrementalReads({ switchedRead: FINISHED_READ, ownBaselineRead: FINISHED_READ }),
		})),
	)
	const fixtureCount = MODEL_SWITCH_FIXTURE_NAMES.length
	expect(scoreModelSwitches(passedResults)[0]).toEqual({
		baselineInspectionModel: "anthropicStandard",
		inspectionModel: "anthropicPremium",
		readMode: "incremental",
		foundPlantedFindingCount: fixtureCount,
		missedPlantedFindingCount: 0,
		lostInspectionFindingCount: 0,
		costDollars: fixtureCount,
		switchOutcome: "passed",
	})

	// fail the first change on one lost finding, and leave out one fixture of the third
	const [firstPassedResult, ...otherPassedResults] = passedResults
	const lostFindingResult = {
		...firstPassedResult,
		lostInspectionFindings: ["src/pay.ts pay"],
		isComparisonPassed: false,
	} as ModelSwitchResult
	const switchOutcomes = scoreModelSwitches([lostFindingResult, ...otherPassedResults.slice(0, -1)]).map(
		({ switchOutcome }) => switchOutcome,
	)
	expect(switchOutcomes).toEqual(["failed", "passed", "not finished"])

	// expect a failed and unfinished fixture to count as not finished
	const unfinishedResult = { ...lostFindingResult, isComparisonComplete: false }
	expect(scoreModelSwitches([unfinishedResult, ...otherPassedResults])[0]?.switchOutcome).toBe("not finished")
})

test("the plan lists an incremental read of every fixture for each change, without a request", async () => {
	const fetchSpy = refuseRequests()
	const plannedReads = await planModelSwitches()
	expect(plannedReads).toHaveLength(MODEL_SWITCHES.length * MODEL_SWITCH_FIXTURE_NAMES.length)
	for (const {
		fixtureName,
		readMode,
		selectedFileCount,
		fileCount,
		selectedPlantedFindingCount,
		finderKind,
	} of plannedReads) {
		expect(readMode).toBe("incremental")
		expect(selectedFileCount).toBeGreaterThan(0)
		expect(selectedFileCount).toBeLessThan(fileCount)
		// expect a planted issue in the selected files of each fixture that has planted issues
		expect(selectedPlantedFindingCount > 0).toBe(fixtureName !== "tech-stack")
		// expect the ordinary finder, because one model of each change shares no file notes
		expect(finderKind).toBe("ordinary")
	}
	expect(new Set(plannedReads.map(({ inspectionKind }) => inspectionKind))).toEqual(
		new Set(["performance", "quality", "upgrades"]),
	)
	expect(await runModelSwitchEval(true)).toBe(0)
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a paid run needs a spend record", async () => {
	await expect(runModelSwitchEval(false)).rejects.toThrow("Set INSPECTION_EVAL_LEDGER")
})

test("a finding in the changed file can close, and every other finding has to stay open", () => {
	const changedFileInspectionFinding = toTestInspectionFinding("src/orders.ts", "listOrders")
	const callerInspectionFinding = toTestInspectionFinding("src/routes.ts", "readOrders")
	const earlierInspectionFindings = [changedFileInspectionFinding, callerInspectionFinding]
	const changedPath = "src/orders.ts"
	expect(
		listLostInspectionFindings(earlierInspectionFindings, { openFindings: [callerInspectionFinding], changedPath }),
	).toEqual([])
	expect(listLostInspectionFindings(earlierInspectionFindings, { openFindings: [], changedPath })).toEqual([
		"src/routes.ts readOrders nPlusOneQuery",
	])
})
