// the dependency tests of an incremental read. they check the controls, middleware, consumers, producers and
// operations that a Security or Performance read adds to its selection, or the full read it needs if they do not fit
import { expect, test } from "bun:test"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandPerformanceReadPaths, expandSecurityReadPaths } from "./inspectionReadDependencies"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import { readTestMap, readTestSource, TEST_READ_FIELDS, TEST_READ_INPUT } from "./sourceReadTestFixtures"

test("a Security read of a changed helper adds the control its calling route imports, or turns full", () => {
	// link the helper and handler to a route with shared middleware
	const previousFiles = new Map([
		["api/helper.ts", "export function loadRow(id) { return db.query(id) }"],
		["api/handler.ts", 'import { loadRow } from "./helper"\nexport function getRow(c) { return loadRow(c.id) }'],
		[
			"api/routes.ts",
			'import { getRow } from "./handler"\nimport { requireOwner } from "./auth"\napp.get("/", requireOwner, getRow)',
		],
		["api/auth.ts", "export function requireOwner(c, next) { return next() }"],
		["large", " ".repeat(4000)],
	])
	const currentFiles = new Map(previousFiles).set(
		"api/helper.ts",
		"export function loadRow(id) { return db.query('select ' + id) }",
	)
	const currentMap = readTestMap(currentFiles)
	const readDecision = decideInspectionRead({
		...TEST_READ_INPUT,
		previous: { ...TEST_READ_FIELDS, map: readTestMap(previousFiles) },
		current: currentMap,
	})

	// include the route's middleware after expanding the handler
	expect(readDecision.mode).toBe("incremental")
	expect(readDecision.paths).not.toContain("api/auth.ts")
	expect(expandSecurityReadPaths(currentMap, readDecision.paths, readDecision.remainingBytes)).toContain("api/auth.ts")

	// require a Full read if the middleware cannot fit
	expect(expandSecurityReadPaths(currentMap, readDecision.paths, 0)).toBeNull()
})

test("a changed or removed proxy or rollout reaches callers and consumers within the remaining bytes", () => {
	// keep the proxy and deployment independent of source imports
	const snapshotFiles = new Map([
		["caller.ts", 'import {ask} from "./helper"'],
		["helper.ts", "export function ask(){return generateText({})}"],
		["queue.ts", 'new Worker("jobs")'],
		["proxy.yml", "timeout: 8"],
		["deploy.yaml", "kind: Deployment"],
		["other.ts", "const color=1"],
	])
	// build the original map
	const previousMap = readTestMap(snapshotFiles)
	for (const removedPath of ["proxy.yml", "deploy.yaml"]) {
		// remove one file and rebuild
		const currentFiles = new Map(snapshotFiles)
		currentFiles.delete(removedPath)
		const sourceRead = readTestSource(currentFiles)
		const readDecision = { paths: [], removed: [removedPath], remainingBytes: 5000 }
		// check which paths the removal affects
		const expandedPaths = expandPerformanceReadPaths(currentFiles, sourceRead, previousMap, readDecision)
		expect(expandedPaths).toContain(removedPath === "proxy.yml" ? "caller.ts" : "queue.ts")
		expect(expandedPaths).not.toContain(removedPath === "proxy.yml" ? "queue.ts" : "caller.ts")
		expect(expandedPaths).not.toContain(removedPath)
		expect(
			expandPerformanceReadPaths(currentFiles, sourceRead, previousMap, { ...readDecision, remainingBytes: 0 }),
		).toBeNull()
	}

	// a new config reaches its operations, and an unrelated change stays local
	const expandChangedPath = (changedPath: string): string[] | null =>
		expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), undefined, {
			paths: [changedPath],
			removed: [],
			remainingBytes: 5000,
		})
	expect(expandChangedPath("proxy.yml")).toContain("helper.ts")
	expect(expandChangedPath("other.ts")).toEqual(["other.ts"])
})

test("a proxy change reaches operations beyond the finder hint limit without pulling in unrelated callers of a logger", () => {
	// a separate model call starts after the first file uses up the hint allowance
	const snapshotFiles = new Map([
		["a.ts", "generateText({})\n".repeat(100)],
		["z.ts", 'import {log} from "./log"\nlog(generateText({}))'],
		["log.ts", "export function log(value){return value}"],
		["other.ts", 'import {log} from "./log"\nlog(1)'],
		["proxy.yml", "timeout: 2"],
		["deploy.yaml", "kind: Deployment"],
	])
	const previousMap = readTestMap(snapshotFiles)
	snapshotFiles.set("proxy.yml", "timeout: null")
	const expandedPaths = expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), previousMap, {
		paths: ["proxy.yml"],
		removed: [],
		remainingBytes: 5000,
	})
	// verify that only affected callers are included
	expect(expandedPaths).toContain("z.ts")
	expect(expandedPaths).not.toContain("other.ts")
	expect(expandedPaths).not.toContain("deploy.yaml")

	// edit the unrelated route while retaining the shared logger in its neighborhood
	const mapAfterProxyChange = readTestMap(snapshotFiles)
	snapshotFiles.set("other.ts", 'import {log} from "./log"\nlog(2)')
	const changedPaths = ["other.ts", "log.ts"]
	expect(
		expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), mapAfterProxyChange, {
			paths: changedPaths,
			removed: [],
			remainingBytes: 0,
		}),
	).toEqual(changedPaths)
})

test("changing a queue watch requires a fresh quote when the consumer cannot fit or resolve", () => {
	// keep the same registrations on each revision and edit only the monitored list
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
	// charge the complete consumer if the quoted allowance allows it
	readDecision.remainingBytes = 500
	expect(expandPerformanceReadPaths(snapshotFiles, readTestSource(snapshotFiles), previousMap, readDecision)).toContain(
		"tasks.ts",
	)
	// price the whole file of a top-level registration once, because the registration has no enclosing function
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
	expect(expandSecurityReadPaths(repositoryMap, ["work.py"], 1)).toBeNull()
	expect(expandSecurityReadPaths(repositoryMap, ["work.py"], 500)?.sort()).toEqual([...snapshotFiles.keys()].sort())
})

test("removing or clearing a shared model control revisits operations without an import edge", () => {
	// keep the provider instruction outside the code import graph
	const snapshotFiles = new Map([
		["resources.yml", "model_timeout: 8"],
		["ask.ts", "generateText({})"],
		["jobs.ts", 'new Worker("jobs")'],
	])
	const previousMap = readTestMap(snapshotFiles)
	for (const isControlDeleted of [false, true]) {
		// remove the control while keeping model calls unchanged
		const currentFiles = new Map(snapshotFiles)
		if (isControlDeleted) {
			currentFiles.delete("resources.yml")
		} else {
			currentFiles.set("resources.yml", "color: green")
		}
		const readDecision = {
			paths: isControlDeleted ? [] : ["resources.yml"],
			removed: isControlDeleted ? ["resources.yml"] : [],
			remainingBytes: 5000,
		}
		const expandedPaths = expandPerformanceReadPaths(
			currentFiles,
			readTestSource(currentFiles),
			previousMap,
			readDecision,
		)
		expect(expandedPaths).toContain("ask.ts")
		expect(expandedPaths).not.toContain("jobs.ts")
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
	// include every affected consumer if they fit
	const readDecision = { paths: ["status.ts"], removed: [], remainingBytes: 500 }
	const sourceRead = readTestSource(snapshotFiles)
	expect(expandPerformanceReadPaths(snapshotFiles, sourceRead, previousMap, readDecision)?.sort()).toEqual(
		[...snapshotFiles.keys()].sort(),
	)
	// escalate with every consumer counted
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
		expect(expandSecurityReadPaths(repositoryMap, ["jobs/work.py"], 500)?.sort()).toEqual(
			[...snapshotFiles.keys()].sort(),
		)
		expect(expandSecurityReadPaths(repositoryMap, ["jobs/work.py"], 1)).toBeNull()
	},
)

test("only an unchanged Python dispatcher can exclude a separate handler, never a shared control", () => {
	const dispatch =
		"from orders import accept\nfrom stock import refresh\nfrom auth import verify\nverify()\njobs={'order':accept,'stock':refresh}\njobs[kind](payload)"
	const files = new Map([
		["orders.py", "def accept(): pass"],
		["stock.py", "def refresh(): pass"],
		["auth.py", "def verify(): pass"],
		["jobs.py", dispatch],
	])
	const previous = readTestMap(files)
	const selection = ["orders.py", "jobs.py"]
	// Keep auth even when a sibling handler is the only use of its module.
	const current = readTestMap(files)
	expect(expandSecurityReadPaths(current, selection, 500, previous)?.sort()).toEqual([
		"auth.py",
		"jobs.py",
		"orders.py",
	])
	expect(expandSecurityReadPaths(current, selection, 500)?.sort()).toEqual([...files.keys()].sort())
	// A direct call keeps the sibling even with an unchanged dispatcher.
	const sharedFiles = new Map(files)
	sharedFiles.set("jobs.py", dispatch.replace("verify()", "verify()\nrefresh()"))
	const sharedMap = readTestMap(sharedFiles)
	expect(expandSecurityReadPaths(sharedMap, selection, 500, sharedMap)?.sort()).toEqual([...files.keys()].sort())
	// Follow every import after a dispatcher edit.
	files.set("jobs.py", `${dispatch}\nrefresh()`)
	expect(expandSecurityReadPaths(readTestMap(files), selection, 500, previous)?.sort()).toEqual(
		[...files.keys()].sort(),
	)
})

test("only executable dispatch connects a handler to a producer and the baseline omits job keys", () => {
	const files = new Map([
		["work.py", "def load(): pass"],
		[
			"main.py",
			`from work import load
# jobs = {"comment":load}
example = '{"text":load}'
jobs = {"real":load}`,
		],
		[
			"dead.ts",
			`// enqueueJob("real")
const example = 'enqueueJob("real")'
enqueueJob("comment")
enqueueJob("text")`,
		],
		["sender.ts", 'jobs.enqueueJob("real",payload)'],
		["producer.py", 'app.send_task("real")'],
		["client.ts", 'queue.sendTask("real")'],
	])
	// Keep all producers that submit the registered job key.
	const map = readTestMap(files)
	expect(expandSecurityReadPaths(map, ["work.py"], 500)?.sort()).toEqual([
		"client.ts",
		"main.py",
		"producer.py",
		"sender.ts",
		"work.py",
	])
	const stored = toStoredInspectionMap(map)
	expect(stored.files.some((file) => "jobHandlers" in file || "submittedJobs" in file)).toBe(false)
})

test("ordinary dictionaries and ambiguous tables keep imported controls in an incremental Security read", () => {
	for (const registration of [
		"OPTIONS = {'nightly': check_limits, 'order': accept}",
		"OPTIONS = {'nightly': check_limits}\nhandlers = {'order':accept}\nhandlers[kind](payload)",
	]) {
		// Put the callback and a shared control in an unchanged module.
		const files = new Map([
			["orders.py", "def accept(): pass"],
			["shared.py", "def check_limits(): pass"],
			["jobs.py", `from orders import accept\nfrom shared import check_limits\n${registration}`],
		])
		// Keep the shared control unless the call and both entries belong to one dispatch table.
		const map = readTestMap(files)
		expect(expandSecurityReadPaths(map, ["orders.py", "jobs.py"], 500, map)?.sort()).toEqual([...files.keys()].sort())
	}
})
