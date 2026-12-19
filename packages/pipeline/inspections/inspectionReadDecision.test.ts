import { expect, test } from "bun:test"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandPerformanceReadPaths, expandSecurityReadPaths } from "./inspectionReadDependencies"
import { expandIncrementalReadPaths, toUnreadInspectionPaths } from "./inspectionReadEvidence"
import { readTestMap, readTestSource } from "./sourceReadTestFixtures"

const map = readTestMap(
	new Map([
		["one", "abc"],
		["two", "1234567"],
	]),
)
const previous = { map, selection: "all", rules: "1", alias: "one", lastFullAt: "2026-01-01T00:00:00Z" }
const input = {
	previous,
	current: map,
	...previous,
	first: false,
	isAncestor: true,
	now: new Date("2026-03-31T00:00:00Z"),
}

test("exactly thirty percent remains incremental and exact renames count once", () => {
	// move the three-byte file to another path
	const current = readTestMap(
		new Map([
			["new", "abc"],
			["two", "1234567"],
		]),
	)
	// count the rename once at the exact threshold
	expect(decideInspectionRead({ ...input, current })).toMatchObject({
		mode: "incremental",
		paths: ["new"],
		removed: ["one"],
		changedBytes: 3,
	})
	expect(decideInspectionRead({ ...input, current: readTestMap(new Map([["two", "1234567"]])) })).toMatchObject({
		mode: "incremental",
		changedBytes: 3,
	})
	expect(
		decideInspectionRead({
			...input,
			current: readTestMap(
				new Map([
					["one", "abc"],
					["two", "1234568"],
				]),
			),
		}).reasons,
	).toEqual(["change"])
})
test("a stored map of an earlier version is no baseline and gives a full read", () => {
	const earlierBaseline = { ...previous, map: { ...map, version: 1 as typeof map.version } }
	expect(decideInspectionRead({ ...input, previous: earlierBaseline })).toMatchObject({
		mode: "full",
		reasons: ["baseline"],
		paths: ["one", "two"],
	})
})

test("a forced reread, missing ancestry, alias and selection changes and day 90 are explicit", () => {
	// distinguish an explicit Full read from incompatible history
	expect(decideInspectionRead({ ...input, ownerFull: true }).reasons).toEqual(["owner"])
	expect(
		decideInspectionRead({ ...input, selection: "some", isAncestor: false, alias: "two", now: new Date("2026-04-01Z") })
			.reasons,
	).toEqual(["selection", "baseline", "model", "age"])
	expect(decideInspectionRead({ ...input, previous: undefined, first: true }).reasons).toEqual(["first"])
	expect(() => decideInspectionRead({ ...input, current: readTestMap(new Map()) })).toThrow()
})
test("shared types reach two edges, cycles terminate, and insufficient coverage forces a full read", () => {
	// link three dependents to one shared type
	const before = new Map([
		["a.ts", "export type A=1"],
		["b.ts", 'import {A} from "./a"'],
		["c.ts", 'import "./b"'],
		["d.ts", 'import "./c"'],
		["large", " ".repeat(800)],
	])
	const after = new Map(before).set("a.ts", "export type A=2")
	const decide = (): ReturnType<typeof decideInspectionRead> =>
		decideInspectionRead({
			...input,
			previous: { ...previous, map: readTestMap(before) },
			current: readTestMap(after),
		})
	// charge only the two required neighbors
	const decision = decide()
	expect(decision.paths).toEqual(["a.ts", "b.ts", "c.ts"])
	expect(decision.remainingBytes).toBe(
		Math.floor(decision.totalBytes / 10) -
			Buffer.byteLength(after.get("b.ts") ?? "") -
			Buffer.byteLength(after.get("c.ts") ?? ""),
	)
	// reduce the allowance by removing the untouched file
	before.delete("large")
	after.delete("large")
	expect(decide().reasons).toEqual(["coverage"])
})

test("a Security read of a changed helper adds the control its calling route imports, or turns full", () => {
	// link the helper and handler to a route with shared middleware
	const before = new Map([
		["api/helper.ts", "export function loadRow(id) { return db.query(id) }"],
		["api/handler.ts", 'import { loadRow } from "./helper"\nexport function getRow(c) { return loadRow(c.id) }'],
		[
			"api/routes.ts",
			'import { getRow } from "./handler"\nimport { requireOwner } from "./auth"\napp.get("/", requireOwner, getRow)',
		],
		["api/auth.ts", "export function requireOwner(c, next) { return next() }"],
		["large", " ".repeat(4000)],
	])
	const after = new Map(before).set("api/helper.ts", "export function loadRow(id) { return db.query('select ' + id) }")
	const current = readTestMap(after)
	const decision = decideInspectionRead({
		...input,
		previous: { ...previous, map: readTestMap(before) },
		current,
	})

	// include the route's middleware after expanding the handler
	expect(decision.mode).toBe("incremental")
	expect(decision.paths).not.toContain("api/auth.ts")
	expect(expandSecurityReadPaths(current, decision.paths, decision.remainingBytes)).toContain("api/auth.ts")

	// require a Full read when the middleware cannot fit
	expect(expandSecurityReadPaths(current, decision.paths, 0)).toBeNull()
})

test("a changed or removed proxy or rollout reaches callers and consumers within the remaining bytes", () => {
	// keep the proxy and deployment independent of source imports
	const files = new Map([
		["caller.ts", 'import {ask} from "./helper"'],
		["helper.ts", "export function ask(){return generateText({})}"],
		["queue.ts", 'new Worker("jobs")'],
		["proxy.yml", "timeout: 8"],
		["deploy.yaml", "kind: Deployment"],
		["other.ts", "const color=1"],
	])
	// build the original map
	const previous = readTestMap(files)
	for (const path of ["proxy.yml", "deploy.yaml"]) {
		// remove one file and rebuild
		const after = new Map(files)
		after.delete(path)
		const sourceRead = readTestSource(after)
		const selection = { paths: [], removed: [path], remainingBytes: 5000 }
		// check which paths the removal affects
		const expanded = expandPerformanceReadPaths(after, sourceRead, previous, selection)
		expect(expanded).toContain(path === "proxy.yml" ? "caller.ts" : "queue.ts")
		expect(expanded).not.toContain(path === "proxy.yml" ? "queue.ts" : "caller.ts")
		expect(expanded).not.toContain(path)
		expect(expandPerformanceReadPaths(after, sourceRead, previous, { ...selection, remainingBytes: 0 })).toBeNull()
	}

	// A new config matters, an unrelated change remains local.
	const expand = (path: string): string[] | null =>
		expandPerformanceReadPaths(files, readTestSource(files), undefined, {
			paths: [path],
			removed: [],
			remainingBytes: 5000,
		})
	expect(expand("proxy.yml")).toContain("helper.ts")
	expect(expand("other.ts")).toEqual(["other.ts"])
})

test("a proxy change reaches operations beyond the finder hint limit without pulling in unrelated callers of a logger", () => {
	// A separate model call starts after the first file exhausts the hint allowance.
	const files = new Map([
		["a.ts", "generateText({})\n".repeat(100)],
		["z.ts", 'import {log} from "./log"\nlog(generateText({}))'],
		["log.ts", "export function log(value){return value}"],
		["other.ts", 'import {log} from "./log"\nlog(1)'],
		["proxy.yml", "timeout: 2"],
		["deploy.yaml", "kind: Deployment"],
	])
	const previous = readTestMap(files)
	files.set("proxy.yml", "timeout: null")
	const expanded = expandPerformanceReadPaths(files, readTestSource(files), previous, {
		paths: ["proxy.yml"],
		removed: [],
		remainingBytes: 5000,
	})
	// verify that only affected callers are included
	expect(expanded).toContain("z.ts")
	expect(expanded).not.toContain("other.ts")
	expect(expanded).not.toContain("deploy.yaml")

	// edit the unrelated route while retaining the shared logger in its neighborhood
	const prior = readTestMap(files)
	files.set("other.ts", 'import {log} from "./log"\nlog(2)')
	const paths = ["other.ts", "log.ts"]
	expect(
		expandPerformanceReadPaths(files, readTestSource(files), prior, { paths, removed: [], remainingBytes: 0 }),
	).toEqual(paths)
})

test("an unread path still in the tree is not counted as a deletion", () => {
	// retain an unread file in the pinned tree
	const currentRepositoryMap = readTestMap(new Map([["two", "1234567"]]))
	expect(
		decideInspectionRead({ ...input, current: currentRepositoryMap, unreadPaths: new Set(["one"]) }),
	).toMatchObject({
		removed: [],
		changedBytes: 0,
	})
})

test("a new scope adds just the missing evidence without invalidating a complete baseline", () => {
	// add a test that the previous selection excluded
	const fileText = "export const value=1"
	const oldFiles = new Map([
		["src/value.ts", fileText],
		["unchanged.ts", "export const ok=true"],
	])
	const priorEvidence = { ...previous, map: readTestMap(oldFiles) }
	const addedTestPath = "specs/value.test.ts"
	const currentMap = readTestMap(
		new Map([...oldFiles, [addedTestPath, "import {value} from '../src/value'\nconsole.log(value)"]]),
	)
	// keep compatible coverage for unchanged dependencies.
	const changedRead = {
		...input,
		previous: priorEvidence,
		current: currentMap,
		policyAdditions: new Set([addedTestPath]),
	}
	expect(decideInspectionRead(changedRead)).toMatchObject({
		mode: "incremental",
		paths: [addedTestPath],
		changedBytes: 0,
	})
	// require a fresh baseline only when the model changes
	expect(decideInspectionRead({ ...changedRead, alias: "opus" })).toMatchObject({ mode: "full", reasons: ["model"] })
	expect(decideInspectionRead({ ...changedRead, current: priorEvidence.map })).toMatchObject({
		mode: "incremental",
		paths: [],
	})
})

test("changing a queue watch requires a fresh quote when the consumer cannot fit or resolve", () => {
	// keep the same registrations on each revision and edit only the monitored list.
	const snapshotFiles = new Map([
		["status.ts", 'for (const name of ["now"]) queue(name).getWaitingCount()'],
		["tasks.ts", 'export function drain(task){\n return new Worker("later",task)\n}'],
	])
	const priorFiles = new Map(snapshotFiles)
	priorFiles.set("status.ts", 'for (const name of ["now","later"]) queue(name).getWaitingCount()')
	const previousMap = readTestMap(priorFiles)
	// check that even one omitted consumer requires a new quote
	const readDecision = { paths: ["status.ts"], removed: [], remainingBytes: 1 }
	expect(expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), previousMap, readDecision)).toBeNull()
	// charge the complete consumer when the quoted allowance allows it.
	readDecision.remainingBytes = 500
	expect(expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), previousMap, readDecision)).toContain(
		"tasks.ts",
	)
	// A top-level registration has no enclosing function. Price the entire file once.
	snapshotFiles.set("tasks.ts", 'new Worker("later",run)\nnew Worker("now",poll)')
	expect(expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), previousMap, readDecision)).toContain(
		"tasks.ts",
	)
	// reject an unresolved registration
	snapshotFiles.delete("tasks.ts")
	expect(expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), previousMap, readDecision)).toBeNull()
})

test("a dispatch path that cannot fit never drops its producer silently", () => {
	// link a producer in TypeScript to a Python job
	const snapshotFiles = new Map([
		["work.py", "def load(): pass"],
		["main.py", 'from work import load\nhandlers={"link":load}'],
		["api.ts", 'enqueueJob("link",payload)'],
	])
	const repositoryMap = readTestMap(snapshotFiles)
	// compare insufficient and sufficient allowances
	expect(expandSecurityReadPaths(repositoryMap, ["work.py"], 1, snapshotFiles)).toBeNull()
	expect(expandSecurityReadPaths(repositoryMap, ["work.py"], 500, snapshotFiles)?.sort()).toEqual(
		[...snapshotFiles.keys()].sort(),
	)
})

test("removing or clearing a shared model control revisits operations without an import edge", () => {
	// keep the provider instruction outside the code import graph.
	const snapshotFiles = new Map([
		["resources.yml", "model_timeout: 8"],
		["ask.ts", "generateText({})"],
		["jobs.ts", 'new Worker("jobs")'],
	])
	const previousMap = readTestMap(snapshotFiles)
	for (const deleted of [false, true]) {
		// remove the control while keeping model calls unchanged.
		const currentFiles = new Map(snapshotFiles)
		if (deleted) {
			currentFiles.delete("resources.yml")
		} else {
			currentFiles.set("resources.yml", "color: green")
		}
		const selection = {
			paths: deleted ? [] : ["resources.yml"],
			removed: deleted ? ["resources.yml"] : [],
			remainingBytes: 5000,
		}
		const paths = expandPerformanceReadPaths(currentFiles, readTestSource(currentFiles), previousMap, selection)
		expect(paths).toContain("ask.ts")
		expect(paths).not.toContain("jobs.ts")
	}
})

test("a policy change distinguishes a filtered test from a deleted one", () => {
	// drop both tests from the production snapshot and only one from the tree.
	const snapshotFiles = new Map([["main.ts", "a".repeat(128)]])
	const previousMap = readTestMap(new Map([...snapshotFiles, ["old.test.ts", "old"], ["kept.test.ts", "kept"]]))
	const unreadPaths = toUnreadInspectionPaths([{ path: "kept.test.ts" }, { path: "main.ts" }], snapshotFiles)
	const readDecision = decideInspectionRead({
		...input,
		previous: { ...previous, map: previousMap },
		current: readTestMap(snapshotFiles),
		unreadPaths,
	})
	expect(readDecision.removed).toEqual(["old.test.ts"])
})

test("a deletion alone rechecks affected calls through the incremental planner", async () => {
	// keep the deletion under the change threshold and the affected call within the expansion allowance.
	const snapshotFiles = new Map([
		["ask.ts", "generateText({})"],
		["other.ts", " ".repeat(2048)],
	])
	const previousMap = readTestMap(new Map([...snapshotFiles, ["resources.yml", "model_timeout: 8"]]))
	const repositoryMap = readTestMap(snapshotFiles)
	const readDecision = decideInspectionRead({
		...input,
		previous: { ...previous, map: previousMap },
		current: repositoryMap,
	})
	expect(readDecision).toMatchObject({ mode: "incremental", paths: [], removed: ["resources.yml"] })

	// require the wrapper to consider deleted controls even without a selected neighbor.
	await expandIncrementalReadPaths({
		previous: previousMap,
		decision: readDecision,
		inspectionKind: "performance",
		snapshotFiles,
		sourceRead: readTestSource(snapshotFiles),
	})
	expect(readDecision).toMatchObject({ mode: "incremental", paths: ["ask.ts"] })
})

test("a newly eligible duplicate cannot take a rename match regardless of file order", () => {
	for (const addedPaths of [
		["aaaPolicy", "new"],
		["new", "zzzPolicy"],
	]) {
		// insert both copies in the specified order
		const changedFiles = new Map<string, string>([["two", "1234567"]])
		for (const filePath of addedPaths) {
			changedFiles.set(filePath, "abc")
		}
		// count only the genuine rename
		const decision = decideInspectionRead({
			...input,
			current: readTestMap(changedFiles),
			policyAdditions: new Set(["aaaPolicy", "zzzPolicy"]),
		})
		expect(decision.changedBytes).toBe(3)
	}
})

test("every affected queue registration counts even across lines and next to another registration", () => {
	// combine inline registrations with a multiline worker
	const snapshotFiles = new Map([
		["status.ts", 'for (const name of ["now"]) queue(name).getWaitingCount()'],
		["one.ts", 'new Worker("later",run)'],
		["two.ts", 'new Worker(\n  "later",\n  runOther\n)'],
		["three.ts", 'new Worker("now",poll); new Worker("later",drain)'],
	])
	const previousMap = readTestMap(
		new Map([...snapshotFiles, ["status.ts", 'for (const name of ["now","later"]) queue(name).getWaitingCount()']]),
	)
	// include every affected consumer when they fit
	const readDecision = { paths: ["status.ts"], removed: [], remainingBytes: 500 }
	const sourceRead = readTestSource(snapshotFiles)
	expect(expandPerformanceReadPaths(snapshotFiles, sourceRead, previousMap, readDecision)?.sort()).toEqual(
		[...snapshotFiles.keys()].sort(),
	)
	// escalate with every consumer counted.
	readDecision.remainingBytes = 30
	expect(expandPerformanceReadPaths(snapshotFiles, sourceRead, previousMap, readDecision)).toBeNull()
})

test.each(["load as run_refresh", "other, load as run_refresh", "(\n other,\n load as run_refresh,\n)"])(
	"a Python alias keeps the producer of a changed handler for %s",
	(handlerImport) => {
		// wire a producer through the imported Python alias
		const snapshotFiles = new Map([
			["jobs/work.py", "def load(): pass"],
			["main.py", `from jobs.work import ${handlerImport}\nhandlers={"link":run_refresh}`],
			["api.ts", 'enqueueJob("link",payload)'],
		])
		const repositoryMap = readTestMap(snapshotFiles)
		// check both sides of the evidence allowance
		expect(expandSecurityReadPaths(repositoryMap, ["jobs/work.py"], 500, snapshotFiles)?.sort()).toEqual(
			[...snapshotFiles.keys()].sort(),
		)
		expect(expandSecurityReadPaths(repositoryMap, ["jobs/work.py"], 1, snapshotFiles)).toBeNull()
	},
)

test("a newly eligible caller never spends the neighbor allowance twice", () => {
	// expose a large test file under the new rules while editing its import
	const previousFiles = new Map([["value.ts", "export const value = 1"]])
	const currentFiles = new Map([
		["value.ts", "export const value = 2"],
		["value.test.ts", `import {value} from './value'\n${"check(value)\n".repeat(20)}`],
	])
	// select the new evidence exactly once and leave the expansion allowance available
	const decision = decideInspectionRead({
		...input,
		previous: { ...previous, map: readTestMap(previousFiles) },
		current: readTestMap(currentFiles),
		policyAdditions: new Set(["value.test.ts"]),
	})
	expect(decision).toMatchObject({
		mode: "incremental",
		paths: ["value.ts", "value.test.ts"],
		uncoveredNeighborPaths: [],
	})
	expect(decision.remainingBytes).toBe(Math.floor(decision.totalBytes / 10))
})
