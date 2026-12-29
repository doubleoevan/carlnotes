// the code that the promptfoo evals share, such as runEval and its report, the gate, the rubric grader, and the tool
// call recorder
import { appendFileSync } from "node:fs"
import { readGitState, saveEvalResult } from "./evalResults"

export { readGitState, saveEvalResult } from "./evalResults"

import { parseArgs } from "node:util"
import { LOW_REASONING_PROVIDER_OPTIONS } from "@carlnotes/models/models"
import { generateText, type LanguageModel, type ModelMessage, Output, type Tool } from "ai"
import {
	type ApiProvider,
	type Assertion,
	type EvaluateResult,
	evaluate,
	type ProviderResponse,
	type TestCase,
} from "promptfoo"
import { z } from "zod"
import { compareInputs, type Fingerprints, fingerprints, modelRoutes } from "./evalFingerprint"
import { toPercentLabel } from "./evalLabels"
import { currentMeasurement } from "./evalSpend"

// turn the prompt registry off as soon as an eval imports the harness, before any case builds a prompt.
// every eval measures the bundled templates in git
delete Bun.env.LANGFUSE_PUBLIC_KEY

// the run's flags: --repeat, how many times each case runs, --inspection-model, the platform model to bind, and
// --dry-run, which lists the bindings without a model call. the inspection findings eval also reads --plan and
// --dogfood-carlnotes
export const { values: evalFlags } = parseArgs({
	args: Bun.argv.slice(2),
	options: {
		repeat: { type: "string", default: "1" },
		"inspection-model": { type: "string" },
		"read-mode": { type: "string" },
		suite: { type: "string" },
		"dry-run": { type: "boolean", default: false },
		...(Bun.main.endsWith("inspectionFindingsEval.ts")
			? {
					"rerun-failed": { type: "boolean" as const },
					plan: { type: "boolean" as const },
					"dogfood-carlnotes": { type: "boolean" as const },
				}
			: {}),
	},
})
const REPEAT_COUNT = Number(evalFlags.repeat)

// reject a repeat count that is not a whole number of 1 or more, before any run rewrites the badge
if (!Number.isInteger(REPEAT_COUNT) || REPEAT_COUNT < 1) {
	throw new Error(`--repeat must be a whole number of 1 or more, not ${evalFlags.repeat}`)
}

// an eval's pass rate, its 95% interval, and whether the rate clears the eval's gate
type GateResult = {
	passRate: number
	intervalLow: number
	intervalHigh: number
	gateText: string
	isBelowGate: boolean
}

// the passed and total run counts, and the pass rate that an eval has to clear, or null for a report-only eval
type ToGateResultOptions = { passedRunCount: number; runCount: number; gatePassRate: number | null }

// one tool call that a chat turn made, with its input
export type RecordedToolCall = { toolName: string; input: unknown }

/**
 * The calls the server made before a turn, as the recorded calls a case reads beside the model's own.
 */
export function toRecordedToolCalls(serverToolCalls: RecordedToolCall[]): RecordedToolCall[] {
	return serverToolCalls.map(({ toolName, input }) => ({ toolName, input }))
}

// one model-graded check. the metric that names it in the report, and the rubric that the grader applies
type CaseRubric = { metric: string; rubric: string }

// a case's rubrics, the output's shape that every rubric starts with, and the material that the writer was given
type ToRubricAssertionsOptions = {
	outputShapeRubric: string
	caseRubrics: CaseRubric[]
	materialLabel: string
	material: unknown
}

// the eval's name, the code under test and its models, the grader and its gate, the checks, and the cases
export type RunEvalOptions = {
	// the eval's folder name, which names its full results in logs/ and its pass count in evals/results/
	name: string
	description: string
	provider: ApiProvider
	// the models that the code under test calls, which each saved result names
	writerModels: LanguageModel[]
	grader: ApiProvider
	// the pass rate that an eval has to clear, or null for an eval that only reports
	gatePassRate: number | null
	defaultAssertions: Assertion[]
	testCases: TestCase[]
	originalCaseCount?: number
	// the line printed under each run's description, such as the output's length and the run's cost
	toCaseLine: (output: string, evaluateResult: EvaluateResult) => string
	// a line printed once after the report, for a number measured across every run
	toSummaryLine?: (evaluateResults: EvaluateResult[]) => string
}

function toVerdict(complete: boolean, groupMiss: boolean, gate: GateResult): string {
	if (!complete) {
		return "incomplete"
	}
	return groupMiss && !gate.isBelowGate ? "group below gate" : gate.gateText
}

/**
 * Runs every case, saves and prints the results, and sets a failing exit code below the eval's gate.
 */
export async function runEval(runEvalOptions: RunEvalOptions): Promise<void> {
	// turn promptfoo's own usage telemetry off
	Bun.env.PROMPTFOO_DISABLE_TELEMETRY = "true"

	// run every case with nothing saved to promptfoo's own database
	const { writerAliases, identity, before } = verifyBindings(runEvalOptions)
	// run the complete test matrix
	const evalRecord = await evaluate(
		{
			description: runEvalOptions.description,
			// the provider builds its own prompts from a case's variables, so this prompt only labels the eval
			prompts: [runEvalOptions.description],
			providers: [runEvalOptions.provider],
			// the grader and the default checks for every case. a list in a case's variables stays one value
			defaultTest: {
				options: { provider: runEvalOptions.grader, disableVarExpansion: true },
				assert: runEvalOptions.defaultAssertions,
			},
			tests: runEvalOptions.testCases,
			writeLatestResults: false,
		},
		{
			cache: false,
			maxConcurrency: runEvalOptions.name === "suggested-replies" || runEvalOptions.name === "text-moderation" ? 1 : 4,
			repeat: REPEAT_COUNT,
		},
	)

	// save the full results for reading an output after a check fails. logs/ is gitignored
	const evaluateSummary = await evalRecord.toEvaluateSummary()
	const resultsPath = `logs/eval-${runEvalOptions.name}.json`
	await Bun.write(resultsPath, JSON.stringify(evaluateSummary, null, 2))

	// measure the eval's pass rate against its gate
	const { successes: successCount, failures: failureCount, errors: errorCount, tokenUsage } = evaluateSummary.stats
	const runCount = evaluateSummary.results.length
	const gateResult = toGateResult({
		passedRunCount: successCount,
		runCount,
		gatePassRate: runEvalOptions.gatePassRate,
	})

	// guard against edits during the run, errors and missing repeats
	const spend = currentMeasurement()?.report()
	const complete =
		compareInputs(before, identity()) === "current" &&
		!spend?.refused &&
		errorCount === 0 &&
		runCount === runEvalOptions.testCases.length * REPEAT_COUNT &&
		runCount > 0
	// promptfoo assigns consecutive test indices to repeats of the same fixture
	const originalSize = runEvalOptions.originalCaseCount ?? runEvalOptions.testCases.length
	const counts = (original: boolean): { passed: number; total: number } => {
		const rows = evaluateSummary.results.filter((row) => row.testIdx < originalSize * REPEAT_COUNT === original)
		return { passed: rows.filter((row) => row.success).length, total: rows.length }
	}
	// credit only deliveries whose first attempts passed every check
	const firstDraftPassed = evaluateSummary.results.filter(
		(row) => row.success && row.response?.metadata?.firstDraftAccepted === true,
	).length
	if (runEvalOptions.name === "podcast-episode-script") {
		console.log("First drafts", firstDraftPassed, "of", runCount, toPercentLabel(firstDraftPassed / runCount))
	}
	// save the pass count for the README badge, with the commit and the models. CI saves nothing
	if (!Bun.env.CI) {
		await saveEvalResult({
			name: runEvalOptions.name,
			passedRunCount: successCount,
			runCount,
			ranOn: new Date().toISOString().slice(0, 10),
			...readGitState(),
			...before,
			...spend,
			complete,
			errorCount,
			repeatCount: REPEAT_COUNT,
			original: counts(true),
			added: counts(false),
			firstDraftPassed: runEvalOptions.name === "podcast-episode-script" ? firstDraftPassed : undefined,
			writerModelIds: writerAliases,
			graderModelId: runEvalOptions.grader.id(),
		})
	}

	const groupMiss = [counts(true), counts(false)].some(
		(group) => group.total > 0 && group.passed / group.total < (runEvalOptions.gatePassRate ?? 0),
	)
	// distinguish a broken measurement and a failed group from the pooled percentage
	const verdict = toVerdict(complete, groupMiss, gateResult)
	// print the report
	printReport(evaluateSummary.results, runEvalOptions.toCaseLine)
	if (REPEAT_COUNT > 1) {
		printPassRates(evaluateSummary.results)
	}
	if (runEvalOptions.toSummaryLine) {
		console.log(`\n${runEvalOptions.toSummaryLine(evaluateSummary.results)}`)
	}
	console.log(
		`\n${successCount} passed, ${failureCount} failed checks, ${errorCount} call errors.`,
		`grading used ${tokenUsage.assertions?.total} tokens`,
	)
	console.log(
		`pass rate ${toPercentLabel(gateResult.passRate)}`,
		`(95% interval ${toPercentLabel(gateResult.intervalLow)} to ${toPercentLabel(gateResult.intervalHigh)}), ${verdict}`,
	)
	console.log(`full results: ${resultsPath}`)

	// add the eval's row to the CI job summary, and set a failing exit code if the pass rate falls below the gate
	const jobSummaryPath = Bun.env.GITHUB_STEP_SUMMARY
	if (jobSummaryPath) {
		const intervalText = `${toPercentLabel(gateResult.intervalLow)} to ${toPercentLabel(gateResult.intervalHigh)}`
		const passedText = `${successCount} of ${runCount}`
		appendFileSync(
			jobSummaryPath,
			`| ${runEvalOptions.name} | ${passedText} | ${toPercentLabel(gateResult.passRate)} | ${intervalText} | ${verdict} |\n`,
		)
	}

	process.exitCode = !complete || gateResult.isBelowGate || groupMiss ? 1 : 0
}

/**
 * Returns a promptfoo provider that grades a rubric on the given model.
 */
export function toRubricGrader(model: LanguageModel): ApiProvider {
	return { id: () => toModelId(model), callApi: (gradingPrompt) => gradeRubric(model, gradingPrompt) }
}

/**
 * Returns one model-graded check for each rubric, with the output's shape before it and the writer's material after it.
 */
export function toRubricAssertions({
	outputShapeRubric,
	caseRubrics,
	materialLabel,
	material,
}: ToRubricAssertionsOptions): Assertion[] {
	// the material as the grader reads it, after each rubric
	const materialText = `${materialLabel}:\n${JSON.stringify(material, null, 2)}`
	return caseRubrics.map(({ metric, rubric }) => ({
		type: "llm-rubric",
		metric,
		// encode once for promptfoo's JSON parse so even the literal string null reaches the grader unchanged
		transform: 'output == null ? (() => {throw Error("Missing answer")})() : JSON.stringify(String(output))',
		value: `${outputShapeRubric} ${rubric.trim()}\n\n${materialText}`,
	}))
}

/**
 * Wraps each tool to record the tool call's name and input before the tool runs.
 */
export function toRecordingTools(
	recordedToolCalls: RecordedToolCall[],
	tools: Record<string, Tool>,
): Record<string, Tool> {
	return Object.fromEntries(
		Object.entries(tools).map(([toolName, chatTool]) => [
			toolName,
			{
				...chatTool,
				execute: (input: unknown, options: Parameters<NonNullable<Tool["execute"]>>[1]) => {
					// record the call, then run the tool. the AI SDK calls execute only after the input passes the tool's schema
					recordedToolCalls.push({ toolName, input })
					return chatTool.execute?.(input, options)
				},
			},
		]),
	)
}

/**
 * Returns an eval's pass rate, its 95% Wilson interval, and whether the rate clears the eval's gate.
 */
export function toGateResult({ passedRunCount, runCount, gatePassRate }: ToGateResultOptions): GateResult {
	// compute the pass rate and its 95% Wilson interval
	const passRate = runCount > 0 ? passedRunCount / runCount : 0
	const zSquared = 1.96 ** 2
	const intervalDenominator = 1 + zSquared / Math.max(runCount, 1)
	const intervalCenter = (passRate + zSquared / (2 * Math.max(runCount, 1))) / intervalDenominator
	const intervalMargin =
		(1.96 *
			Math.sqrt((passRate * (1 - passRate)) / Math.max(runCount, 1) + zSquared / (4 * Math.max(runCount, 1) ** 2))) /
		intervalDenominator

	// keep the interval inside 0 to 1
	const intervalBounds = {
		intervalLow: Math.max(0, intervalCenter - intervalMargin),
		intervalHigh: Math.min(1, intervalCenter + intervalMargin),
	}

	// a report-only eval has no gate to fall below
	if (gatePassRate === null) {
		return { passRate, ...intervalBounds, gateText: "report only", isBelowGate: false }
	}

	// name the gate that the pass rate clears or falls below
	const isBelowGate = passRate < gatePassRate
	const gateText = `${isBelowGate ? "below" : "clears"} its ${toPercentLabel(gatePassRate)} gate`
	return { passRate, ...intervalBounds, gateText, isBelowGate }
}

// a model's id, which names its LiteLLM alias
function toModelId(model: LanguageModel): string {
	return typeof model === "string" ? model : model.modelId
}

// grade one rubric. promptfoo sends its grading prompt as a JSON list of chat messages, the first a system message
async function gradeRubric(model: LanguageModel, gradingPrompt: string): Promise<ProviderResponse> {
	const { output, usage } = await generateText({
		output: Output.object({ schema: z.object({ reason: z.string(), pass: z.boolean() }) }),
		providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
		model,
		messages: JSON.parse(gradingPrompt) as ModelMessage[],
		allowSystemInMessages: true,
	})
	const tokenUsage = { total: usage.totalTokens, prompt: usage.inputTokens, completion: usage.outputTokens }
	return { output: JSON.stringify({ ...output, score: output.pass ? 1 : 0 }), tokenUsage }
}

// print each run of each case with its case line, then one line for each check
function printReport(
	evaluateResults: EvaluateResult[],
	toCaseLine: (output: string, evaluateResult: EvaluateResult) => string,
): void {
	for (const evaluateResult of evaluateResults.toSorted((first, second) => first.testIdx - second.testIdx)) {
		console.log(`\n${evaluateResult.success ? "PASS" : "FAIL"}  ${evaluateResult.testCase.description}`)

		// print only the error for a run whose provider broke. that run has no output and no checks
		const output = evaluateResult.response?.output
		if (typeof output !== "string") {
			console.log(`      Call failed — ${evaluateResult.error}`)
			continue
		}
		console.log(`      ${toCaseLine(output, evaluateResult)}`)

		// print one line for each check, with a failed check's reason
		for (const checkResult of evaluateResult.gradingResult?.componentResults ?? []) {
			const failureReasonSuffix = checkResult.pass ? "" : `: ${checkResult.reason}`
			console.log(`      ${checkResult.pass ? "pass" : "FAIL"}  ${checkResult.assertion?.metric}${failureReasonSuffix}`)
		}
	}
}

// print how many of each case's runs passed, in case order
function printPassRates(evaluateResults: EvaluateResult[]): void {
	console.log("\npass rates:")
	const orderedEvaluateResults = evaluateResults.toSorted((first, second) => first.testIdx - second.testIdx)
	const caseDescriptions = new Set(orderedEvaluateResults.map((evaluateResult) => evaluateResult.testCase.description))
	for (const caseDescription of caseDescriptions) {
		const caseEvaluateResults = evaluateResults.filter(
			(evaluateResult) => evaluateResult.testCase.description === caseDescription,
		)
		const passedRunCount = caseEvaluateResults.filter((evaluateResult) => evaluateResult.success).length
		console.log(`      ${passedRunCount} of ${caseEvaluateResults.length}  ${caseDescription}`)
	}
}

// reject accidental grading in deterministic suites
export const codeOnly: ApiProvider = {
	id: () => "code",
	callApi: async () => ({ error: "No model grader configured" }),
}

function verifyBindings(runEvalOptions: RunEvalOptions): {
	writerAliases: string[]
	identity: () => Fingerprints
	before: Fingerprints
} {
	const writerAliases = runEvalOptions.writerModels.map(toModelId)
	const price = currentMeasurement()?.prices
	const grader = runEvalOptions.grader.id()
	const routes = modelRoutes()
	const route = (alias: string): string => price?.get(alias)?.model ?? routes.get(alias)?.model ?? alias
	// verify served model identities before a billable request
	for (const alias of [...writerAliases, ...grader.split(", ")]) {
		if (price && alias !== "code" && (!price.has(alias) || price.get(alias)?.model !== routes.get(alias)?.model)) {
			throw Error(`Unverified deployment: ${alias}`)
		}
	}
	// capture the dirty tree and prevent self grading
	const identity = (): Fingerprints => fingerprints(runEvalOptions.name, writerAliases, grader)
	const before = identity()
	if (writerAliases.some((alias) => grader.split(", ").some((id) => route(alias) === route(id)))) {
		throw Error("The grader and writer must be independent")
	}

	return { writerAliases, identity, before }
}
