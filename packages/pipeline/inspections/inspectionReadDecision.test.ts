import { expect, test } from "bun:test"
import { decideInspectionRead } from "./inspectionReadDecision"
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
