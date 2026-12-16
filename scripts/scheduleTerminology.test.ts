import { expect, test } from "bun:test"
import { readdirSync, readFileSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import { readSourceFiles } from "./sourceFiles"

// match a whole word or an identifier segment, including camel case and constant names
const REJECTED_FREQUENCY_TERM = /(?:\b|_)(?:cadences?|CADENCES?)(?![a-z])|Cadences?(?![a-z])/

test("schedule terminology catches field names, type names and constants", () => {
	// cover spelling variants without matching an unrelated word
	for (const name of [
		"cadence",
		"Cadence",
		"inspectionCadence",
		"InspectionCadence",
		"cadenceLabels",
		"INSPECTION_CADENCE",
	]) {
		expect(REJECTED_FREQUENCY_TERM.test(name)).toBe(true)
	}
	expect(REJECTED_FREQUENCY_TERM.test("decadence")).toBe(false)
	expect(REJECTED_FREQUENCY_TERM.test("inspectionFrequency")).toBe(false)
})

test("use frequency for how often a schedule runs", () => {
	// include new files before they are staged
	const violations: string[] = []
	function check(filePath: string, fileText: string): void {
		if (REJECTED_FREQUENCY_TERM.test(filePath)) {
			violations.push(filePath)
		}
		if (!REJECTED_FREQUENCY_TERM.test(fileText)) {
			return
		}

		// a rename records the exact old requirement heading so OpenSpec can find it
		for (const [index, line] of fileText.split("\n").entries()) {
			// skip excluded specification lines
			if (filePath.startsWith("openspec/changes/") && line.startsWith("- FROM: `### Requirement: ")) {
				continue
			}
			// record the location of each matching line
			if (REJECTED_FREQUENCY_TERM.test(line)) {
				violations.push(`${filePath}:${index + 1}`)
			}
		}
	}

	// check identifiers and copy together, omitting the examples in this test
	for (const { filePath, fileText } of readSourceFiles(["apps", "packages", "scripts", "evals"])) {
		if (filePath !== "scripts/scheduleTerminology.test.ts") {
			check(filePath, fileText)
		}
	}

	// Check the main specs only inside the real planning root, including nested capabilities.
	const specsRoot = resolve("openspec/specs")
	expect(realpathSync(specsRoot)).toBe(specsRoot)
	function checkSpecs(directory: string): void {
		// Resolve each parent before descending and each file before reading.
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			// check that each path stays under the specification root
			const path = resolve(directory, entry.name)
			expect(realpathSync(path)).toBe(path)
			// recurse into directories and check specification files
			if (entry.isDirectory()) {
				checkSpecs(path)
			} else if (entry.name === "spec.md") {
				check(path.slice(specsRoot.length + 1), readFileSync(path, "utf8"))
			}
		}
	}
	// start at the verified root
	checkSpecs(specsRoot)

	// cover the mobile snapshots, docs, prompts and active change proposals
	const patterns = [
		"contracts/*.json",
		"apps/docs/src/content/**/*.{md,mdx}",
		"apps/docs/*.md",
		"packages/models/prompts/*.md",
		"README.md",
		"AGENTS.md",
		"{apps,packages}/*/AGENTS.md",
	]
	// include the active changes in the scan
	for (const change of readdirSync("openspec/changes", { withFileTypes: true })) {
		if (change.isDirectory() && change.name !== "archive") {
			patterns.push(`openspec/changes/${change.name}/**/*.md`)
		}
	}
	// check every file matched by the selected patterns
	for (const pattern of patterns) {
		for (const filePath of new Bun.Glob(pattern).scanSync()) {
			check(filePath, readFileSync(filePath, "utf8"))
		}
	}
	// report all terminology violations together
	expect(violations, "Use frequency for schedules in these files").toEqual([])
})
