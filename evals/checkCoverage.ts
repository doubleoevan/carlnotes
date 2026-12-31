import { existsSync } from "node:fs"
import { FALLBACK_PROMPT_TEMPLATES } from "@carlnotes/models/prompts/fetch"
import { suiteDirectory, suiteInputs } from "./evalFingerprint"
import { coverageIssues, promptCoverage, promptfooSuites } from "./promptCoverage"

// block external access even when a shell contains live settings
delete Bun.env.LANGFUSE_PUBLIC_KEY
Bun.env.LITELLM_BASE_URL = "http://127.0.0.1:1"
Bun.env.LITELLM_MASTER_KEY = "offline"
globalThis.fetch = Object.assign(async () => {
	throw Error("The coverage check cannot use the network")
}, globalThis.fetch)
// load the controls after disabling external access
const { GRADER_CALIBRATION_CASES: controls } = await import("./grader-calibration/graderCalibrationCases")
const { scripts } = await Bun.file("package.json").json()
const files = [...new Bun.Glob("**/*.md").scanSync("packages/models/prompts")].map((name) => name.slice(0, -3))
const issues = coverageIssues(files, promptCoverage, scripts)
const registry = Object.keys(FALLBACK_PROMPT_TEMPLATES)
// the Security proof grader loads only its own bundled prompt outside the production registry
const proofTemplate = "grade-security-proof"
const proofLoader = await Bun.file("evals/inspection-findings/securityProofEval.ts").text()
if (!proofLoader.includes(`"packages/models/prompts/${proofTemplate}.md"`) || registry.includes(proofTemplate)) {
	issues.push("Check the Security proof grader's local template")
}
// check registration in both directions
const reviewTemplate = "grade-review-evidence"
const reviewLoader = await Bun.file("evals/review-pipeline/reviewJudges.ts").text()
if (!reviewLoader.includes("packages/models/prompts/grade-review-evidence.md") || registry.includes(reviewTemplate)) {
	issues.push("Check the local review panel template")
}
// Verify every production template and require both local judge files.
for (const stem of new Set([...registry, ...files])) {
	if (!files.includes(stem) || (stem !== proofTemplate && stem !== reviewTemplate && !registry.includes(stem))) {
		issues.push(`${stem} registry mismatch`)
	}
}
for (const suite of promptfooSuites) {
	// resolve every entry and dependency with no calls to a writer
	const entry = scripts[`eval:${suite}`]?.split(" ").at(-1)
	if (!entry || !existsSync(entry)) {
		issues.push(`no entry for ${suite}`)
	}
	// verify indirect files as well as prompt stems
	const { writer, checks } = suiteInputs(suite)
	for (const path of [...writer, ...checks]) {
		if (!existsSync(path)) {
			issues.push(`${suite} missing ${path}`)
		}
	}
	// check shared directories just once
	const directory = suiteDirectory(suite)
	if (suite !== directory) {
		continue
	}
	// check both outcomes for literal criteria, generated key facts and every output shape
	for (const file of new Bun.Glob("*Rubrics.ts").scanSync(`evals/${directory}`)) {
		const module = await import(`./${directory}/${file}`)
		const matching = controls.filter((c) => c.calibratedEval.evalName === suite)
		for (const [name, value] of Object.entries(module)) {
			// probe the generated list with a single unique fact
			if (name === "toKeyFactsRubric") {
				const rubric = module.toKeyFactsRubric(["PROBE"]).split("PROBE")[0]
				if (!paired(matching.filter((c) => c.rubric.startsWith(rubric)))) {
					issues.push(`${suite} key facts`)
				}
			} else if (name.includes("OUTPUT_SHAPE_RUBRIC")) {
				// check written and link shapes separately
				for (const shape of typeof value === "object" && value ? Object.values(value) : [value]) {
					if (!paired(matching.filter((c) => c.calibratedEval.evalRubrics.OUTPUT_SHAPE_RUBRIC === shape))) {
						issues.push(`${suite} ${name}`)
					}
				}
				// require a passing and failing example for each exported criterion
			} else if (name.endsWith("_RUBRIC") && !paired(matching.filter((c) => c.rubric === value))) {
				issues.push(`${suite} ${name}`)
			}
		}
	}
}
for (const entry of controls) {
	// match each verdict to its opposite on the same rubric, input and grader
	const key = (item: typeof entry): string =>
		JSON.stringify([
			item.calibratedEval.evalName,
			item.calibratedEval.material,
			item.calibratedEval.evalRubrics.OUTPUT_SHAPE_RUBRIC,
			item.rubric,
		])
	if (
		!controls.some(
			(c) => key(c) === key(entry) && c.fixedOutput !== entry.fixedOutput && c.isPassExpected !== entry.isPassExpected,
		)
	) {
		issues.push(`Unpaired ${entry.description}`)
	}
}
// report all missing pairs together
if (issues.length) {
	throw Error(issues.join("\n"))
}
console.log(
	files.length,
	"prompts,",
	promptfooSuites.length,
	"promptfoo suites,",
	controls.length,
	"paired calibration examples",
)

function paired(rows: { isPassExpected: boolean }[]): boolean {
	return new Set(rows.map((row) => row.isPassExpected)).size === 2
}
