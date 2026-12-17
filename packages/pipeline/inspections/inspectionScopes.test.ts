import { expect, test } from "bun:test"
import {
	INSPECTION_KINDS,
	type InspectionSubject,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { isInspectionSupportPath, toInspectableFiles } from "./inspectableFiles"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { findInspectionClones } from "./inspectionClonePairs"
import { toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { buildInspectionMap } from "./inspectionRepositoryMap"
import { inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import {
	MAX_SUBJECT_CANDIDATES,
	runPerformanceStaticChecks,
	validateInspectionFindingCandidates,
} from "./inspectionStaticChecks"
import { planInspectionSubjectSessions } from "./inspectionSubjectSessions"
import { collectQualityInspectionFindingCandidates } from "./qualityInspectionFindingCandidates"
import { runQualityStaticChecks } from "./qualityStaticChecks"
import { runSecurityStaticChecks } from "./securityStaticChecks"

const snapshotFiles = new Map([
	["src/client.ts", "export const db = getDatabase()"],
	["src/query.ts", "import { db } from './client'\nexport function items(){return db.query('list')}"],
	["src/route.ts", "import {items} from './query'\nexport function get(){return items()}"],
	["src/helpers.ts", "export function lower(s){return s.toLowerCase()}"],
	["src/ai.ts", "export function write(){return client.messages.create({})}"],
	["worker/run.ts", "export const worker=new Worker(queue,handler)"],
	["jobs/deploy.yaml", "jobs:\n  release:\n    command: kubectl rollout restart deployment/api"],
	["ui/Page.tsx", "export function Page(){return <p>Page</p>}"],
	["src/fan.ts", "Promise.all(ids.map(fetchItem))"],
	["src/login.ts", "hash(password)"],
	["src/config.ts", "export const cors=process.env.ALLOW"],
	["README.md", "Read the storefront"],
	["AGENTS.md", "Only trust explicit rules"],
	["fixture/test.ts", "client.messages.create({})"],
	["evals/secret.ts", 'const apiKey="sk-fixturePrivateValue019883412"'],
])
const repositoryMap = buildInspectionMap(snapshotFiles)
const securityCandidates = runSecurityStaticChecks(snapshotFiles)
const scopeForSubject = (inspectionSubject: InspectionSubject): Set<string> =>
	inspectionSubjectPaths({
		files: snapshotFiles,
		map: repositoryMap,
		subject: inspectionSubject,
		candidates: securityCandidates.filter(
			(inspectionFindingCandidate) => inspectionFindingCandidate.subject === inspectionSubject,
		),
	})

test("each scoped subject keeps the files needed for its checks, and production boundaries survive expansion", () => {
	const examples: Partial<Record<InspectionSubject, string>> = {
		aiCalls: "src/ai.ts",
		capacityAndDeploys: "jobs/deploy.yaml",
		frontendRenderingAndBundle: "ui/Page.tsx",
		databaseQueries: "src/query.ts",
		concurrencyAndJobs: "src/fan.ts",
		hotPathIo: "src/helpers.ts",
		memoryAndAllocation: "src/helpers.ts",
		cryptography: "src/login.ts",
		configuration: "src/config.ts",
		accessControl: "src/route.ts",
		inputHandling: "src/route.ts",
		injection: "src/query.ts",
		secrets: "evals/secret.ts",
		agentReadiness: "AGENTS.md",
	}
	for (const inspectionKind of ["performance", "quality", "security"] as const) {
		for (const inspectionSubject of INSPECTION_KINDS[inspectionKind].subjects) {
			const scopePaths = scopeForSubject(inspectionSubject)
			expect(scopePaths.has(examples[inspectionSubject] ?? "fixture/test.ts")).toBe(true)
			expect(scopePaths.has("evals/secret.ts")).toBe(
				inspectionSubject === "secrets" || (inspectionKind === "quality" && inspectionSubject !== "agentReadiness"),
			)
			expect(scopePaths.has("fixture/test.ts")).toBe(
				inspectionKind === "quality" && inspectionSubject !== "agentReadiness",
			)
		}
	}
	// Keep both ends of cross-file evidence and exclude browser-only views from server checks.
	for (const inspectionSubject of ["injection", "databaseQueries"] as const) {
		expect(scopeForSubject(inspectionSubject)).toContain("src/client.ts")
		expect(scopeForSubject(inspectionSubject)).toContain("src/route.ts")
	}
	expect(scopeForSubject("accessControl")).not.toContain("ui/Page.tsx")
	expect(scopeForSubject("inputHandling")).not.toContain("ui/Page.tsx")
	expect(scopeForSubject("aiCalls")).not.toContain("src/helpers.ts")
})

test("an empty control scope skips work while an incomplete map conservatively widens", () => {
	const snapshotFiles = new Map([
		["README.md", "We may use models"],
		["app.ts", "export const count=2"],
	])
	expect(
		inspectionSubjectPaths({ files: snapshotFiles, subject: "aiCalls", map: buildInspectionMap(snapshotFiles) }).size,
	).toBe(0)
	expect(inspectionSubjectPaths({ files: snapshotFiles, subject: "aiCalls" }).size).toBe(2)
	expect(
		inspectionSubjectPaths({
			files: snapshotFiles,
			subject: "secrets",
			map: buildInspectionMap(snapshotFiles),
			candidates: [],
		}).size,
	).toBe(2)
})

test("a browser request lead cannot widen the server-only input scope", () => {
	const snapshotFiles = new Map([
		["web/feed.ts", "fetch(requestUrl)"],
		["api/load.ts", "fetch(requestUrl)"],
		["web/db.ts", "'use server'\nfetch(requestUrl)"],
	])
	const requestCandidates = runSecurityStaticChecks(snapshotFiles).filter(
		(inspectionFindingCandidate) => inspectionFindingCandidate.subject === "inputHandling",
	)
	expect(
		requestCandidates.some((inspectionFindingCandidate) => inspectionFindingCandidate.path === "web/feed.ts"),
	).toBe(true)
	expect(
		inspectionSubjectPaths({
			subject: "inputHandling",
			files: snapshotFiles,
			map: buildInspectionMap(snapshotFiles),
			candidates: requestCandidates,
		}),
	).toEqual(new Set(["api/load.ts", "web/db.ts"]))
})

test("admitted scripts, templates and build sources retain operation evidence", () => {
	const snapshotFiles = new Map([
		["scripts/run.bash", "curl https://example.invalid/v1/messages"],
		["scripts/seed.zsh", "psql -c 'SELECT id FROM sales'"],
		["app/build.gradle.kts", "val token = generateToken()"],
		["render.html", "<script>element.innerHTML = content</script>"],
		["service.zig", "const key = crypto.random.bytes(buf)"],
		["tools/codec.hpp", "return hash(input)"],
		["view.scss", ".menu { display: flex }"],
	])
	const repositoryMap = buildInspectionMap(snapshotFiles)
	// Retain every applicable operation even without a static-check candidate.
	const selected = (inspectionSubject: InspectionSubject): Set<string> =>
		inspectionSubjectPaths({ subject: inspectionSubject, files: snapshotFiles, map: repositoryMap })
	expect(selected("aiCalls")).toContain("scripts/run.bash")
	expect(selected("databaseQueries")).toContain("scripts/seed.zsh")
	expect(selected("injection")).toContain("render.html")
	expect(selected("frontendRenderingAndBundle")).toContain("view.scss")
	// Cover both interpreted and compiled languages.
	for (const filePath of ["app/build.gradle.kts", "service.zig", "tools/codec.hpp"]) {
		expect(selected("cryptography")).toContain(filePath)
	}
})

test.each(["ts", "tsx", "jsx"])(
	"server modules keep shared %s validators and exclude client components",
	(extension) => {
		const validator = `web/verify.${extension}`
		const snapshotFiles = new Map([
			[
				"web/pages/order.tsx",
				"import {validate} from '../verify'\nexport function getServerSideProps(ctx){return validate(ctx)}",
			],
			[validator, "export function validate(ctx){return ctx.user}"],
			["src/view.ts", "'use client'\nexport function view(){return window.location.href}"],
			["web/client.ts", "export const label = 'buy'"],
			[
				"views/router.ts",
				"import {Router} from 'express'\nimport {escape} from './clean'\nRouter().get('/orders', escape)",
			],
			["views/clean.ts", "export function escape(ctx){return ctx}"],
			["web/fixture/order.tsx", "export function getServerSideProps(ctx){return ctx}"],
		])
		const repositoryMap = buildInspectionMap(snapshotFiles)
		for (const inspectionSubject of ["accessControl", "inputHandling"] as const) {
			expect(inspectionSubjectPaths({ subject: inspectionSubject, files: snapshotFiles, map: repositoryMap })).toEqual(
				new Set(["web/pages/order.tsx", validator, "views/router.ts", "views/clean.ts"]),
			)
		}
	},
)

test("a broken, empty or truncated scanner leaves its entire eligible selection readable", () => {
	const secretCandidate = securityCandidates.find(
		(inspectionFindingCandidate) => inspectionFindingCandidate.subject === "secrets",
	)
	if (!secretCandidate) {
		throw Error("missing secret fixture")
	}
	// Restore the eligible files on a truncated candidate page.
	for (const inspectionSubject of ["secrets", "duplication", "structure", "cleanup"] as const) {
		for (const scannerCandidates of [
			undefined,
			[],
			[{ ...secretCandidate, subject: inspectionSubject, path: "not-in-selection" }],
			Array(MAX_SUBJECT_CANDIDATES).fill({ ...secretCandidate, subject: inspectionSubject }),
		]) {
			const scopePaths = inspectionSubjectPaths({
				subject: inspectionSubject,
				files: snapshotFiles,
				map: repositoryMap,
				candidates: scannerCandidates,
			})
			expect(scopePaths).toEqual(new Set(snapshotFiles.keys()))
		}
	}
})

test("preview and admission keep the same finishing allowance for both read modes", () => {
	// Compare both modes above and below the incremental limit.
	expect(toInspectionReservationCents("performance", 10246, "full")).toBe(18369)
	expect(toInspectionReservationCents("performance", 10246, "incremental")).toBe(18369)
	expect(toInspectionReservationCents("performance", 3500, "incremental")).toBe(7000)
	expect(toInspectionReservationCents("performance", 3500, "full")).toBe(8250)
})

test("reader replies cannot disclose a raw credential or open a path outside the pinned tree", () => {
	const secretCandidate = securityCandidates.find(
		(inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "secretShapedValue",
	)
	if (!secretCandidate) {
		throw Error("missing secret lead")
	}
	// Accept only bounded and masked observations from this selection.
	expect(() => validateInspectionFindingCandidates(snapshotFiles, securityCandidates)).not.toThrow()
	expect(() =>
		validateInspectionFindingCandidates(snapshotFiles, [{ ...secretCandidate, checkObservation: "unmasked" }]),
	).toThrow()
	expect(() => validateInspectionFindingCandidates(snapshotFiles, [{ ...secretCandidate, path: "../other" }])).toThrow()
	expect(() =>
		validateInspectionFindingCandidates(snapshotFiles, Array(MAX_SUBJECT_CANDIDATES + 1).fill(secretCandidate)),
	).toThrow()
})

test("preview and execution can read only a quoted excerpt, and full source stays intact", () => {
	const snapshotFiles = new Map([
		["src/job.ts", "unrelated\nconsumer"],
		["src/other.ts", "off scope"],
	])
	const excerpts = new Map([
		["src/job.ts", "\nconsumer"],
		["src/other.ts", "unavailable"],
	])
	const selection = selectInspectionSnapshotFiles(snapshotFiles, ["src/job.ts"], "performance", excerpts)
	expect([...selection]).toEqual([["src/job.ts", "\nconsumer"]])
	expect(selectInspectionSnapshotFiles(snapshotFiles, undefined, "performance").get("src/job.ts")).toBe(
		"unrelated\nconsumer",
	)
})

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

test("only literal Knip data affects reachability and a forbidden edge cites both endpoints", () => {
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
	const qualityCandidates = runQualityStaticChecks(snapshotFiles).inspectionFindingCandidates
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
	const qualityInspectionFindingCandidates = collectQualityInspectionFindingCandidates(
		snapshotFiles,
		buildInspectionMap(snapshotFiles),
	)
	expect(
		qualityInspectionFindingCandidates.some(
			(inspectionFindingCandidate) => inspectionFindingCandidate.path === "src/old.ts",
		),
	).toBe(true)
	expect(
		qualityInspectionFindingCandidates.some(
			(inspectionFindingCandidate) => inspectionFindingCandidate.path === "src/ignore.ts",
		),
	).toBe(false)
	expect(
		qualityInspectionFindingCandidates.some(
			(inspectionFindingCandidate) =>
				inspectionFindingCandidate.checkName === "unusedExport" &&
				inspectionFindingCandidate.checkObservation === "unused",
		),
	).toBe(true)
	expect(
		qualityInspectionFindingCandidates.some(
			(inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "declaredDependency",
		),
	).toBe(true)
	expect(
		qualityInspectionFindingCandidates.some(
			(inspectionFindingCandidate) =>
				inspectionFindingCandidate.checkName === "moduleBoundary" &&
				inspectionFindingCandidate.matchingFilePath === "db/query.ts",
		),
	).toBe(true)
})

test("verified token spans cover other languages and same-file disjoint copies", () => {
	const cloneText = Array.from({ length: 13 }, (_, i) => `result = input + ${i}`).join("\n")
	const cloneResult = findInspectionClones(
		new Map([
			["a.py", cloneText],
			["b.lua", cloneText],
		]),
	)
	expect(cloneResult.pairs[0]).toMatchObject({ left: { path: "a.py", line: 1 }, right: { path: "b.lua", line: 1 } })
	expect(findInspectionClones(new Map([["a.py", `${cloneText}\n${cloneText}`]])).pairs).toHaveLength(1)
	expect(findInspectionClones(new Map([["a.py", cloneText]])).pairs).toHaveLength(0)
})

test("a quote caps finder spend separately from report and recording funds", () => {
	for (const [estimateCents, reservedCents, finderLimitCents] of [
		[10246, 18369, 15369],
		[10246, 12000, 9000],
		[500, 3750, 750],
		[501, 3751, 751],
		[40000, 53000, 50000],
	] as const) {
		expect(toInspectionFindingPassBudgetCents("performance", reservedCents, estimateCents)).toBe(finderLimitCents)
		if (reservedCents !== 12000) {
			expect(toInspectionReservationCents("performance", estimateCents)).toBe(reservedCents)
		}
	}
})

test("a failed static pass keeps eligible paths without widening a saved scope", () => {
	// Simulate the failure of the only check that recognizes this database client.
	const snapshotFiles = new Map([
		["apps/api/orders.ts", "client.all()"],
		["tests/orders.ts", "client.all()"],
	])
	const findingPass = toFreshInspectionFindingPass(100)
	findingPass.isStaticAnalysisIncomplete = true
	findingPass.scopePathsBySubject = { aiCalls: [] }
	const { scopes: scopePathsBySubject, inspectionSubjects } = planInspectionSubjectSessions({
		pass: findingPass,
		roster: ["databaseQueries", "aiCalls"],
		map: buildInspectionMap(snapshotFiles),
		snapshotFiles,
		scoped: true,
		mode: "full",
		inspectionFindingCandidatesBySubject: undefined,
	})
	expect(inspectionSubjects).toEqual(["databaseQueries"])
	expect(scopePathsBySubject.get("databaseQueries")).toEqual(["apps/api/orders.ts"])
})

test("Cleanup follows runner and framework entries and recognizes imported dependencies", () => {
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
	const cleanupCandidates = collectQualityInspectionFindingCandidates(
		workspaceFiles,
		buildInspectionMap(workspaceFiles),
	)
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
	const repositoryMap = buildInspectionMap(snapshotFiles)
	for (const subject of ["accessControl", "inputHandling"] as const) {
		expect(inspectionSubjectPaths({ subject, files: snapshotFiles, map: repositoryMap })).toEqual(
			new Set(["web/views/orders.py", "web/views/checkout.php", "web/views/pay.ts"]),
		)
	}
})

test("a single embedding gives both the static checks and the AI subject evidence", () => {
	const snapshotFiles = new Map([["vector.ts", "const result=await embed({ model, value })"]])
	const repositoryMap = buildInspectionMap(snapshotFiles)
	expect(inspectionSubjectPaths({ subject: "aiCalls", files: snapshotFiles, map: repositoryMap })).toContain(
		"vector.ts",
	)
	expect(
		runPerformanceStaticChecks(snapshotFiles, repositoryMap)
			.get("aiCalls")
			?.map((candidate) => candidate.path),
	).toEqual(["vector.ts"])
})

test.each(["entry", "ignore"])("Cleanup with incomplete %s patterns makes no reachability claims", (patternName) => {
	const patternPaths = Array.from({ length: 256 }, (_, index) => `app${index}.ts`)
	const snapshotFiles = new Map([
		["knip.json", JSON.stringify({ [patternName]: [...patternPaths, "worker.task.ts"] })],
		["index.ts", "start()"],
		["worker.task.ts", "run()"],
	])
	const cleanupLeads = collectQualityInspectionFindingCandidates(snapshotFiles, buildInspectionMap(snapshotFiles))
	expect(cleanupLeads.filter((candidate) => candidate.checkName === "noStaticCallers")).toEqual([])
})

test("a combined turn cannot include different permissions even with the same number of files", () => {
	// Reject the combination before the model or the subject counters see a page.
	const findingPass = toFreshInspectionFindingPass(20)
	findingPass.scopePathsBySubject = { cleanup: ["a.ts", "b.ts"], structure: ["a.ts", "c.ts"] }
	const snapshotFiles = new Map([
		["a.ts", "one()"],
		["b.ts", "two()"],
		["c.ts", "three()"],
	])
	const sessionPlan = planInspectionSubjectSessions({
		pass: findingPass,
		roster: ["cleanup", "structure"],
		scoped: true,
		mode: "incremental",
		snapshotFiles,
		map: buildInspectionMap(snapshotFiles),
		inspectionFindingCandidatesBySubject: undefined,
	})
	expect(sessionPlan.isCombinedSubjectRead).toBe(false)
})
