import { expect, test } from "bun:test"
import {
	buildInspectionMap,
	inspectionDirectory,
	inspectionMapPage,
	readModuleIndex,
	unchangedInspectionFiles,
} from "./inspectionRepositoryMap"

test("rechecks invalidate changed modules, removed edges, transitive callers and root settings", () => {
	const files = new Map([
		["lib/a.ts", "export function a(){}"],
		["ui/b.ts", 'import {a} from "../lib/a"'],
		["app/c.ts", 'import "../ui/b"'],
		["other/d.ts", "function d(){}"],
	])
	// remove a file from the original map
	const before = buildInspectionMap(files)
	files.delete("lib/a.ts")
	expect([...unchangedInspectionFiles(before, buildInspectionMap(files))]).toEqual(["other/d.ts"])
	// change the package manifest
	files.set("package.json", "{}")
	expect(unchangedInspectionFiles(before, buildInspectionMap(files)).size).toBe(0)
})
test("map entries cite lines and resolve reverse edges without executing source", () => {
	const files = new Map([
		["api.ts", 'import {query} from "./db"\napp.get("/", query)\nthrow new Error("must not execute")'],
		["db.ts", "export function query(){return db.select()}"],
		["job.py", "def nightly():\n    schedule()"],
		["unknown.xyz", "unparsed"],
	])
	// build the map twice and compare entries
	const map = buildInspectionMap(files)
	expect(map).toEqual(buildInspectionMap(new Map([...files].reverse())))
	expect(map.files[1]).toMatchObject({ path: "db.ts", queries: [1], callers: ["api.ts"] })
	// check references and indexed locations
	expect(map.files[0]?.routes).toEqual([2])
	expect(map.files[2]?.jobs).toEqual([2])
	expect(inspectionMapPage(map, 0, 270)).toContain('"next"')
	// remove the database module and rebuild
	files.delete("db.ts")
	const next = buildInspectionMap(files, map)
	expect(next.files[0]?.unresolved).toContain("./db")
	expect(next.files[0]?.references).toEqual([])
	// check the digest and callers
	expect(next.digest).not.toBe(map.digest)
	expect(map.files[1]?.callers).toEqual(["api.ts"])
})
test("the shared prefix lists each module once and a lookup stays inside it", () => {
	// populate a directory with many routes
	const files = new Map<string, string>()
	for (let i = 0; i < 200; i++) {
		files.set(`apps/api/route${i}.ts`, "export function handler(){}")
	}
	// add a web module and inspect the directory
	files.set("apps/web/secret.ts", "export const unrelated=1")
	const map = buildInspectionMap(files)
	expect(inspectionDirectory(map).split("\n")).toHaveLength(2)
	// check the module page and byte limit
	const page = readModuleIndex(map, "apps/api/", 0)
	expect(page).not.toContain("apps/web")
	expect(page).toContain('"next"')
	expect(Buffer.byteLength(page)).toBeLessThanOrEqual(6000)
	expect(readModuleIndex(map, "apps/api/route11.ts", 0)).toContain("handler")
})
