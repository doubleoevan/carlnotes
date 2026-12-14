import { expect, test } from "bun:test"
import { buildInspectionMap } from "./inspectionRepositoryMap"
import { runPerformanceStaticChecks } from "./inspectionStaticChecks"

test("routes reach blocking helpers and database checks exclude bounded and in-memory work", () => {
	const files = new Map([
		["handler.ts", 'import {load} from "./helper"\napp.get("/",load)'],
		["helper.ts", "export function load(){ readFileSync(file) }"],
		["cli.ts", "readFileSync(file)"],
		["queries.ts", "list.map(id=>db.query(id));\ndb.select().limit(10);"],
		["all.ts", "db.users.findMany()"],
		["bounded.ts", "db.users.findMany({take:5});"],
		["memory.ts", "items.map(x=>x.select())"],
		["comments.ts", "// db.users.findMany()"],
	])
	const inspectionFindingCandidates = runPerformanceStaticChecks(files, buildInspectionMap(files))
	expect(inspectionFindingCandidates.get("hotPathIo")).toEqual([
		{ entry: "handler.ts", path: "helper.ts", line: 1, subject: "hotPathIo", checkName: "blockingRequest" },
	])
	expect(
		inspectionFindingCandidates
			.get("databaseQueries")
			?.map((inspectionFindingCandidate) => inspectionFindingCandidate.checkName),
	).toEqual(["unboundedRead", "loopQuery"])
})

test("only invocation, worker and release candidates count, with 100 per subject in file order", () => {
	// Ignore examples, comments, quoted code and lint-only CI.
	const decoys = new Map([
		["README.md", "generateText()"],
		["wrappers.ts", "export function callModel() { return null }"],
		["bucket.tf", 'resource "aws_s3_bucket" "images" {}'],
		["docs/example.ts", "new Worker()"],
		["lint.yml", "run: bun lint"],
		[
			"demo.ts",
			'/*\nnew Queue("jobs")\n*/\nconst s = "generateText()"\n// ai.messages.create()\nrun() // worker.run()',
		],
	])
	expect(runPerformanceStaticChecks(decoys).size).toBe(0)

	// Wrappers, aliases, provider endpoints and configuration all point at real lines.
	const files = new Map([
		...decoys,
		[
			"call.ts",
			"import { generateText as invoke } from 'ai'\ninvoke(options)\nclient.chat.completions.create(options)\ncallModel(input)",
		],
		["api.py", 'post("https://api.test/v1/messages")'],
		["config.yaml", "  litellm_params:"],
		["jobs.ts", "Worker.create({taskQueue: name})\nnew Queue('a')"],
		[".github/workflows/ship.yml", "run: flyctl deploy"],
		["Dockerfile", "CMD bun run worker"],
	])
	const checks = runPerformanceStaticChecks(files, buildInspectionMap(files))
	expect(checks.get("aiCalls")?.map((site) => site.line)).toEqual([1, 2, 3, 4, 1])
	expect(
		checks
			.get("capacityAndDeploys")
			?.map((site) => site.checkName)
			.sort(),
	).toEqual(["release", "release", "workerQueue", "workerQueue"])

	// Each list is capped independently.
	files.set("many.js", "generateText(config)\nnew Worker(name)\n".repeat(200))
	for (const subject of ["aiCalls", "capacityAndDeploys"] as const) {
		expect(runPerformanceStaticChecks(files).get(subject)).toHaveLength(100)
	}
})

test("a worker can invoke a model and keep a database hint on the same line", () => {
	const checks = runPerformanceStaticChecks(
		new Map([["jobs.ts", "new Worker(() => streamChatReply(db.users.findMany()))"]]),
	)
	expect([...checks.keys()].sort()).toEqual(["aiCalls", "capacityAndDeploys", "databaseQueries"])
})
