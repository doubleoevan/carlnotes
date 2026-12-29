import { expect, test } from "bun:test"
import { isMapOperation, visibleQueueControls } from "./inspectionMapOperations"
import { readInspectionRulebook } from "./inspectionRulebook"
import { createQualityComparisons, functionRanges } from "./qualityComparisons"
import type { ReportInspectionFindingCandidate } from "./qualityStaticChecks"
import { toTestSourceReaderFile } from "./sourceReadTestFixtures"

function compareQualityFiles(
	files: Map<string, string>,
	mappedFilesByPath: Map<string, ReturnType<typeof toTestSourceReaderFile> & { callers: string[] }>,
	add: ReportInspectionFindingCandidate,
): void {
	// capture the comparisons without invoking a model
	const checks = createQualityComparisons(
		functionRanges([...mappedFilesByPath.values()]),
		readInspectionRulebook(files),
	)
	for (const [path, text] of files) {
		checks.inspectFile(path, text)
	}
	checks.report(add, { pairs: [], complete: true })
}

test("promote consumer registrations without treating queue names and worker types as consumers", () => {
	const workerQueueCandidate = {
		checkName: "workerQueue",
		path: "src/queue.ts",
		subject: "capacityAndDeploys",
		line: 1,
	} as const
	for (const text of [
		"taskQueue: FILES,",
		"queue.add('thumbnail')",
		"import type { CreateWorkerOptions } from './types'",
		"new Worker(new URL('a',root))",
		"queueName: string",
	]) {
		expect(isMapOperation(workerQueueCandidate, [text])).toBe(false)
	}

	// retain every structured dispatch and each independently registered consumer
	expect(isMapOperation(workerQueueCandidate, ["return new Worker(name, handler)"])).toBe(true)
	expect(isMapOperation(workerQueueCandidate, ["createWorker({"])).toBe(true)
	expect(isMapOperation({ ...workerQueueCandidate, checkObservation: "dispatch" }, ["new Worker("])).toBe(true)
	expect(
		isMapOperation(workerQueueCandidate, ["new Worker(file,opts)", "import {Worker} from 'node:worker_threads'"]),
	).toBe(false)
	expect(isMapOperation({ ...workerQueueCandidate, path: "tasks.go" }, ["w:= worker.New(c,queue,opts)"])).toBe(true)
})

test("distinguish model config and single key reads from actual operations", () => {
	const unboundedReadCandidate = {
		checkName: "unboundedRead",
		path: "src/data.ts",
		subject: "databaseQueries",
		line: 1,
	} as const
	expect(isMapOperation(unboundedReadCandidate, ["Promise.all([getA(),getB()])"])).toBe(false)
	expect(isMapOperation(unboundedReadCandidate, ["db.select().from(carts).where(eq(carts.id, id))"])).toBe(false)

	// leave collections, optional predicates and joins available for judgment
	expect(isMapOperation(unboundedReadCandidate, ["db.select().from(carts).where(eq(carts.userId, id))"])).toBe(true)
	expect(
		isMapOperation(unboundedReadCandidate, ["db.select().from(carts).where(or(eq(carts.id, id), publicCarts))"]),
	).toBe(true)
	expect(
		isMapOperation(unboundedReadCandidate, ["db.select().from(carts).leftJoin(lines).where(eq(carts.id,id))"]),
	).toBe(true)
	const aiModelCallCandidate = { ...unboundedReadCandidate, checkName: "modelCall", subject: "aiCalls" } as const
	expect(isMapOperation(aiModelCallCandidate, ["await provider.messages.create(req)"])).toBe(true)
	expect(isMapOperation({ ...aiModelCallCandidate, path: "model.yaml" }, ["litellm_params:"])).toBe(false)
})

test("exclude forwarding components, numerical defaults and unrelated rules without hiding duplicate calculations", () => {
	const files = new Map<string, string>([
		["tax.ts", "function tax(p){ return Math.floor(p * 1225 / 1000 + Number.EPSILON) }"],
		["bill.ts", "function bill(p){ return Math.floor(p * 1225 / 1000 + Number.EPSILON) }"],
		["one.tsx", "function view(p){ return <Other {...p} elements={elements} /> }"],
		["two.tsx", "function view(p){ return <Other {...p} elements={elements} /> }"],
		["store.ts", "function writeStore(p){ console.log(p) }"],
		["AGENTS.md", "Every store must keep its tests and log files."],
	])
	// expose every mapped function to the same guide
	const mappedFilesByPath = new Map(
		[...files].map(([path, text]) => {
			const name = text.match(/function (\w+)/)?.[1]
			const symbols = name ? [{ name, kind: "function" as const, line: 1, endLine: 1, exported: false }] : []
			return [path, { ...toTestSourceReaderFile(path, { symbols }), callers: [] }]
		}),
	)

	// require one duplicated operation and no component or output check
	const sites = new Set<string>()
	compareQualityFiles(files, mappedFilesByPath, (_subject, path, _line, checkName) => sites.add(`${path} ${checkName}`))
	expect([...sites]).toEqual(["bill.ts matchingFunctions"])
})

test("compare thrown and returned errors only on matching requests and decoders", () => {
	// preserve a common operation with incompatible handling of an unreadable error
	const files = new Map([
		[
			"a.ts",
			"async function sendOrderData(){const res=await send(order); if(!res.ok){throw new Error((await reason(res)) ?? 'failed')} return res.json()}",
		],
		[
			"b.ts",
			"async function sendJobData(){const reply=await send(job); if(reply.ok)return null; return (await reason(reply)) ?? 'invalid'}",
		],
		[
			"c.ts",
			"async function sendTaskData(){const reply=await other(task); if(reply.ok)return null; return (await reason(reply)) ?? 'invalid'}",
		],
		[
			"d.ts",
			"async function sendNoteData(){const reply=await send(note); if(reply.ok)return null; return (await detail(reply)) ?? 'invalid'}",
		],
		[
			"e.ts",
			"async function sendPageData(){const reply=await send(page); if(reply.ok)return null; return (await reason(previous)) ?? 'invalid'}",
		],
	])
	// map the same verb and object suffix across separate implementations
	const mappedFilesByPath = new Map(
		[...files].map(([path, text]) => {
			const name = text.match(/function (\w+)/)?.[1] ?? ""
			const symbols = [{ name, kind: "function" as const, line: 1, endLine: 1, exported: true }]
			return [path, { ...toTestSourceReaderFile(path, { symbols }), callers: [] }]
		}),
	)

	// keep just the two endpoints using the same boundary
	const pairs: string[][] = []
	compareQualityFiles(files, mappedFilesByPath, (_subject, path, _line, checkName, _reason, matchingSite) => {
		if (checkName === "siblingFailures" && matchingSite) {
			pairs.push([path, matchingSite.path])
		}
	})
	expect(pairs).toEqual([["a.ts", "b.ts"]])
})

test("limit queue context after checking scope and count escaped UTF-8 bytes", () => {
	// keep every underlying site even when a large index needs more space than the prompt
	const sites = Array.from({ length: 5000 }, (_, index) => ({ path: `jobs/${index}`, line: 1 }))
	const allowedPaths = new Set(sites.slice(71).map(({ path }) => path))
	const visibleControls = visibleQueueControls(sites, allowedPaths)
	expect(visibleControls.controlSites).toEqual(sites.slice(71, 91))
	expect(visibleControls.hasMoreControlSites).toBe(true)
	expect(sites).toHaveLength(5000)
	// measure the serialized index, including escapes and multibyte paths
	const largeControlSites = [
		{ path: "倉".repeat(1000), line: 1 },
		{ path: '"'.repeat(600), line: 2 },
	]
	const clippedControls = visibleQueueControls(largeControlSites, new Set(largeControlSites.map(({ path }) => path)))
	expect(clippedControls.controlSites).toEqual(largeControlSites.slice(0, 1))
	expect(clippedControls.hasMoreControlSites).toBe(true)
	expect(visibleQueueControls(sites, new Set()).hasMoreControlSites).toBeUndefined()
})

test("skip ambiguous same-line declarations and retain the first matching guides up to the subject limit", () => {
	// give a long source line the same range for every nested function
	const symbols = Array.from({ length: 3000 }, (_, index) => ({
		name: `part${index}`,
		kind: "function" as const,
		line: 1,
		endLine: 1,
		exported: false,
	}))
	const file = { ...toTestSourceReaderFile("cart.ts", { symbols }), callers: [] }
	expect(functionRanges([file])).toEqual([])
	// use a small subject allowance to exercise a file governed by many rules
	const guides = new Map(
		Array.from(
			{ length: 25 },
			(_, index) => [`.agents/skills/rule${index}/SKILL.md`, "Cart must use the audit logger."] as const,
		),
	)
	const checks = createQualityComparisons(
		[["cart.ts", [{ line: 1, endLine: 1, name: "cart" }]]],
		readInspectionRulebook(guides),
		2,
	)
	checks.inspectFile("cart.ts", "function cart(){console.log(1)}")
	const conflicts: string[] = []
	checks.report((_subject, _path, _line, check) => conflicts.push(check), { pairs: [], complete: true })
	expect(conflicts).toEqual(["writtenRule", "writtenRule"])
})
