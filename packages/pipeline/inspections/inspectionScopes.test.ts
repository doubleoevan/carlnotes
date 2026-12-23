import { expect, test } from "bun:test"
import {
	INSPECTION_KINDS,
	type InspectionSubject,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { MAX_SUBJECT_CANDIDATES, validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import { planInspectionSubjectSessions } from "./inspectionSubjectSessions"
import { readTestMap, runTestSecurityChecks } from "./sourceReadTestFixtures"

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
const repositoryMap = readTestMap(snapshotFiles)
const securityCandidates = await runTestSecurityChecks(snapshotFiles)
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
		inspectionSubjectPaths({ files: snapshotFiles, subject: "aiCalls", map: readTestMap(snapshotFiles) }).size,
	).toBe(0)
	expect(inspectionSubjectPaths({ files: snapshotFiles, subject: "aiCalls" }).size).toBe(2)
	expect(
		inspectionSubjectPaths({
			files: snapshotFiles,
			subject: "secrets",
			map: readTestMap(snapshotFiles),
			candidates: [],
		}).size,
	).toBe(2)
})

test("a browser request lead cannot widen the server-only input scope", async () => {
	const snapshotFiles = new Map([
		["web/feed.ts", "fetch(requestUrl)"],
		["api/load.ts", "fetch(requestUrl)"],
		["web/db.ts", "'use server'\nfetch(requestUrl)"],
	])
	const requestCandidates = (await runTestSecurityChecks(snapshotFiles)).filter(
		(inspectionFindingCandidate) => inspectionFindingCandidate.subject === "inputHandling",
	)
	expect(
		requestCandidates.some((inspectionFindingCandidate) => inspectionFindingCandidate.path === "web/feed.ts"),
	).toBe(true)
	expect(
		inspectionSubjectPaths({
			subject: "inputHandling",
			files: snapshotFiles,
			map: readTestMap(snapshotFiles),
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
	const repositoryMap = readTestMap(snapshotFiles)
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

test("settings, schemas and scripts in a web folder are frontend evidence only beside frontend code", () => {
	const backendFiles = new Map([
		["main.swift", "func total(items: [Int]) -> Int { items.reduce(0, +) }"],
		["web/settings.json", "{}"],
		["web/orders.sql", "SELECT id FROM orders"],
		["web/start.sh", "exec web"],
	])
	// a page beside the same files brings them all into the scope
	const pageFiles = new Map([...backendFiles, ["web/orders.ts", "export const title = 'Orders'"]])
	const [backendPaths, pagePaths] = [backendFiles, pageFiles].map((snapshotFiles) =>
		inspectionSubjectPaths({
			subject: "frontendRenderingAndBundle",
			files: snapshotFiles,
			map: readTestMap(snapshotFiles),
			candidates: [],
		}),
	)
	expect(backendPaths).toEqual(new Set())
	expect(pagePaths).toEqual(new Set([...pageFiles.keys()].filter((filePath) => filePath.startsWith("web/"))))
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
		const repositoryMap = readTestMap(snapshotFiles)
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
	expect(toInspectionReservationCents("performance", 10246, "full")).toBe(23492)
	expect(toInspectionReservationCents("performance", 10246, "incremental")).toBe(23492)
	expect(toInspectionReservationCents("performance", 3500, "incremental")).toBe(10000)
	expect(toInspectionReservationCents("performance", 3500, "full")).toBe(10000)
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

test("a quote caps finder spend separately from report and recording funds", () => {
	for (const [estimateCents, reservedCents, finderLimitCents] of [
		[10246, 23492, 20492],
		[10246, 12000, 9000],
		[500, 4000, 1000],
		[501, 4002, 1002],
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
		map: readTestMap(snapshotFiles),
		snapshotFiles,
		scoped: true,
		mode: "full",
		inspectionFindingCandidatesBySubject: undefined,
	})
	expect(inspectionSubjects).toEqual(["databaseQueries"])
	expect(scopePathsBySubject.get("databaseQueries")).toEqual(["apps/api/orders.ts"])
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
		map: readTestMap(snapshotFiles),
		inspectionFindingCandidatesBySubject: undefined,
	})
	expect(sessionPlan.isCombinedSubjectRead).toBe(false)
})
