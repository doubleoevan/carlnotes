import { expect, test } from "bun:test"
import { isInspectionSupportPath, toInspectableFiles } from "./inspectableFiles"
import { inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import { findTestClones, readTestMap, runTestPerformanceChecks, runTestQualityChecks } from "./sourceReadTestFixtures"

test("support groups apply before priority and the secret scan admits only safe templates", () => {
	const supportPaths = [
		"ui/__tests__/package.json",
		"nested/evals/demo.ts",
		"examples/input.ts",
		"src/mocks/file.ts",
		"src/fixtures/a.ts",
		"demo/a.ts",
		"root.test.js",
	]
	expect(supportPaths.every(isInspectionSupportPath)).toBe(true)
	const treeEntries = [
		...supportPaths,
		".env",
		".env.local",
		".env.example",
		"src/app.ts",
		"Dockerfile",
		"plan.tfstate",
	].map((filePath) => ({ path: filePath, size: 30 }))
	const selected = (inspectionKind: "performance" | "security" | "quality"): string[] =>
		toInspectableFiles({ inspectionKind, treeEntries, modulePaths: null }).files.map(
			(inspectableFile) => inspectableFile.path,
		)
	expect(selected("performance").filter(isInspectionSupportPath)).toEqual([])
	for (const inspectionKind of ["security", "quality"] as const) {
		expect(selected(inspectionKind)).toContain("root.test.js")
	}
	// Exclude local secrets even when checking test data.
	expect(selected("security")).toContain(".env.example")
	expect(selected("security")).not.toContain(".env.local")
	expect(selected("security")).not.toContain("plan.tfstate")
	expect(selected("security")).toContain("Dockerfile")
})

test("only literal Knip data affects reachability and a forbidden edge cites both endpoints", async () => {
	const snapshotFiles = new Map([
		["knip.jsonc", '{/* data */"entry":["web/start.ts"],"ignore":["src/ignore.ts"]}'],
		["knip.ts", 'throw new Error("never load")'],
		["AGENTS.md", "web must not import db"],
		["web/start.ts", "import {read} from '../db/query'\nread()"],
		["db/query.ts", "export const read=()=>1\nexport const unused=()=>2"],
		["src/ignore.ts", "export const ignored=0"],
		["src/old.ts", "export const stale=0"],
		["package.json", '{"dependencies":{"left-pad":"1.3.0"}}'],
	])
	// Verify the actual reader payload retains both ends and the governing rule.
	const qualityCandidates = await runTestQualityChecks(snapshotFiles)
	validateInspectionFindingCandidates(snapshotFiles, qualityCandidates)
	expect(
		qualityCandidates.find((inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "moduleBoundary"),
	).toMatchObject({
		path: "web/start.ts",
		matchingFilePath: "db/query.ts",
		matchingStartLine: 1,
		checkObservation: "AGENTS.md:1",
	})
	// Check the reachable files and unused declarations separately.
	expect(qualityCandidates.some((inspectionFindingCandidate) => inspectionFindingCandidate.path === "src/old.ts")).toBe(
		true,
	)
	expect(
		qualityCandidates.some((inspectionFindingCandidate) => inspectionFindingCandidate.path === "src/ignore.ts"),
	).toBe(false)
	expect(
		qualityCandidates.some(
			(inspectionFindingCandidate) =>
				inspectionFindingCandidate.checkName === "unusedExport" &&
				inspectionFindingCandidate.checkObservation === "unused",
		),
	).toBe(true)
	expect(
		qualityCandidates.some(
			(inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "declaredDependency",
		),
	).toBe(true)
})

test("verified token spans cover other languages and same-file disjoint copies", () => {
	const cloneText = Array.from({ length: 13 }, (_, i) => `result = input + ${i}`).join("\n")
	const cloneResult = findTestClones(
		new Map([
			["a.py", cloneText],
			["b.lua", cloneText],
		]),
	)
	expect(cloneResult.pairs[0]).toMatchObject({ left: { path: "a.py", line: 1 }, right: { path: "b.lua", line: 1 } })
	expect(findTestClones(new Map([["a.py", `${cloneText}\n${cloneText}`]])).pairs).toHaveLength(1)
	expect(findTestClones(new Map([["a.py", cloneText]])).pairs).toHaveLength(0)
})

test("Cleanup follows runner and framework entries and recognizes imported dependencies", async () => {
	// Include a package that resolves inside the workspace and one used only through its types.
	const workspaceFiles = new Map([
		[
			"package.json",
			JSON.stringify({ dependencies: { "@carlnotes/db": "workspace:*" }, devDependencies: { "@types/node": "1" } }),
		],
		["index.ts", 'import {db} from "@carlnotes/db"\nimport path from "node:path"'],
		["packages/db/index.ts", "export const db=0"],
		["example.test.ts", 'import "./assertions"'],
		["assertions.ts", "export const checks=1"],
		["example.spec.ts", "describe('case', run)"],
		["Preview.stories.tsx", "export default { component: Preview }"],
		["vite.config.ts", "export default {}"],
	])
	// Reject false positives on reachable code and the declarations above.
	const cleanupCandidates = await runTestQualityChecks(workspaceFiles)
	expect(
		cleanupCandidates.filter(
			(inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "noStaticCallers",
		),
	).toEqual([])
	expect(
		cleanupCandidates.filter(
			(inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "declaredDependency",
		),
	).toEqual([])
})

test("Tech Stack keeps every workspace manifest even for a root-only edit", () => {
	const manifests = new Map([
		["package.json", "root"],
		["pkg/package.json", "workspace"],
	])
	expect(
		selectInspectionSnapshotFiles(manifests, ["package.json"], "upgrades", new Map([["package.json", "fragment"]])),
	).toEqual(manifests)
})

test("server handlers keep their Security subjects in folders also used for rendering", () => {
	const snapshotFiles = new Map([
		["web/views/orders.py", "def orders(request): return list_orders(request.user)"],
		["web/views/checkout.php", "<?php checkout($_POST);"],
		["web/views/pay.ts", "export async function POST(request: Request) { return submit(await request.json()) }"],
		["web/views/order.tsx", "'use client'\nexport function Order(){return null}"],
	])
	const repositoryMap = readTestMap(snapshotFiles)
	for (const subject of ["accessControl", "inputHandling"] as const) {
		expect(inspectionSubjectPaths({ subject, files: snapshotFiles, map: repositoryMap })).toEqual(
			new Set(["web/views/orders.py", "web/views/checkout.php", "web/views/pay.ts"]),
		)
	}
})

test("a single embedding gives both the static checks and the AI subject evidence", () => {
	const snapshotFiles = new Map([["vector.ts", "const result=await embed({ model, value })"]])
	const repositoryMap = readTestMap(snapshotFiles)
	expect(inspectionSubjectPaths({ subject: "aiCalls", files: snapshotFiles, map: repositoryMap })).toContain(
		"vector.ts",
	)
	expect(
		runTestPerformanceChecks(snapshotFiles)
			.get("aiCalls")
			?.map((candidate) => candidate.path),
	).toEqual(["vector.ts"])
})

test.each(["entry", "ignore"])(
	"Cleanup with incomplete %s patterns makes no reachability claims",
	async (patternName) => {
		const patternPaths = Array.from({ length: 256 }, (_, index) => `app${index}.ts`)
		const snapshotFiles = new Map([
			["knip.json", JSON.stringify({ [patternName]: [...patternPaths, "worker.task.ts"] })],
			["index.ts", "start()"],
			["worker.task.ts", "run()"],
		])
		const cleanupLeads = await runTestQualityChecks(snapshotFiles)
		expect(cleanupLeads.filter((candidate) => candidate.checkName === "noStaticCallers")).toEqual([])
	},
)
