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
