import { expect, test } from "bun:test"
import { suiteInputs } from "./evalFingerprint"
import { isolatedSuites, promptfooSuites } from "./promptCoverage"

const text = await Bun.file(".github/workflows/evals.yml").text()
const workflow = Bun.YAML.parse(text) as {
	on: { push: { paths: string[] } }
	jobs: { evals: { services: Record<string, unknown>; "timeout-minutes": number } }
}

test("run calibration first and every registered writer on its input paths", () => {
	// read the sequential suite list as the job sees it
	const selection = text.split("for eval_name in ")[1]?.split("; do")[0]?.replaceAll("\\", "").trim().split(/\s+/) ?? []
	expect(selection[0]).toBe("grader-calibration")
	const triggers = workflow.on.push.paths.map((p) => new Bun.Glob(p))
	for (const suite of promptfooSuites) {
		// check every route into the writer
		expect(selection.filter((name) => name === suite)).toHaveLength(1)
		for (const path of suiteInputs(suite).writer) {
			expect(
				triggers.some((t) => t.match(path)),
				path,
			).toBe(true)
		}
	}
})

test("skip pushes touching only the root manifest or dependency lock", () => {
	const paths = workflow.on.push.paths.map((path) => new Bun.Glob(path))
	for (const file of ["package.json", "bun.lock"]) {
		expect(paths.some((path) => path.match(file))).toBe(false)
	}
})

test("keep CI report-only with isolated fixtures and retained evidence", () => {
	// distinguish weekly repeats from push measurements
	expect(workflow.jobs.evals["timeout-minutes"]).toBe(150)
	expect(text).toContain("== 'push' && '1' || '3'")
	expect(text).toContain("::warning::evals")
	expect(text).toContain("logs/eval-*.json")
	expect(text).not.toContain("--save")
	// verify fixture routing before any secrets are injected
	expect(Object.keys(workflow.jobs.evals.services)).toEqual(["postgres", "wsproxy"])
	expect(text).toContain("--preserve-env=DATABASE_URL,DATABASE_WS_PROXY,REDIS_URL")
	expect(text).toContain("db:prepare:smoke --migrate-only")
	expect(text).toContain("Not run — temporary test database unavailable")
	for (const name of isolatedSuites) {
		expect(text).toContain(name)
	}
})
