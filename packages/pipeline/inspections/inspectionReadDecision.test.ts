import { expect, test } from "bun:test"
import { decideInspectionRead, expandSecurityReadPaths } from "./inspectionReadDecision"
import { buildInspectionMap } from "./inspectionRepositoryMap"

const map = buildInspectionMap(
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
	const current = buildInspectionMap(
		new Map([
			["new", "abc"],
			["two", "1234567"],
		]),
	)
	expect(decideInspectionRead({ ...input, current })).toMatchObject({
		mode: "incremental",
		paths: ["new"],
		removed: ["one"],
		changedBytes: 3,
	})
	expect(decideInspectionRead({ ...input, current: buildInspectionMap(new Map([["two", "1234567"]])) })).toMatchObject({
		mode: "incremental",
		changedBytes: 3,
	})
	expect(
		decideInspectionRead({
			...input,
			current: buildInspectionMap(
				new Map([
					["one", "abc"],
					["two", "1234568"],
				]),
			),
		}).reasons,
	).toEqual(["change"])
})
test("a forced reread, missing ancestry, alias and selection changes and day 90 are explicit", () => {
	expect(decideInspectionRead({ ...input, ownerFull: true }).reasons).toEqual(["owner"])
	expect(
		decideInspectionRead({ ...input, selection: "some", isAncestor: false, alias: "two", now: new Date("2026-04-01Z") })
			.reasons,
	).toEqual(["selection", "baseline", "model", "age"])
	expect(decideInspectionRead({ ...input, previous: undefined, first: true }).reasons).toEqual(["first"])
	expect(() => decideInspectionRead({ ...input, current: buildInspectionMap(new Map()) })).toThrow()
})
test("shared types reach two edges, cycles terminate, and insufficient coverage forces a full read", () => {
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
			previous: { ...previous, map: buildInspectionMap(before) },
			current: buildInspectionMap(after),
		})
	const decision = decide()
	expect(decision.paths).toEqual(["a.ts", "b.ts", "c.ts"])
	expect(decision.remainingBytes).toBe(
		Math.floor(decision.totalBytes / 10) -
			Buffer.byteLength(after.get("b.ts") ?? "") -
			Buffer.byteLength(after.get("c.ts") ?? ""),
	)
	before.delete("large")
	after.delete("large")
	expect(decide().reasons).toEqual(["coverage"])
})

test("a Security read of a changed helper adds the control its calling route imports, or turns full", () => {
	// a helper, the handler that calls it, the route that calls the handler, and the middleware the route applies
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
	const current = buildInspectionMap(after)
	const decision = decideInspectionRead({
		...input,
		previous: { ...previous, map: buildInspectionMap(before) },
		current,
	})

	// the planner reaches the route through the handler, and Security adds the route's middleware
	expect(decision.mode).toBe("incremental")
	expect(decision.paths).not.toContain("api/auth.ts")
	expect(expandSecurityReadPaths(current, decision.paths, decision.remainingBytes)).toContain("api/auth.ts")

	// no bytes left for the middleware turns the read full
	expect(expandSecurityReadPaths(current, decision.paths, 0)).toBeNull()
})
