import { expect, test } from "bun:test"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { gradeRegistryGuide } from "./gradeRegistryGuides"
import { gradeSkillEntries } from "./gradeSkillEntries"

const entry: SkillEntry = {
	name: "hono",
	registry: "npm",
	api: "bun",
	id: "adapter",
	source: "https://example.invalid/guide",
	range: ">=5.0.0 <6.0.0",
	checkedThrough: "5.0.6",
	changedAt: "5.0.0",
	lookFor: "Imports of hono/bun.",
	why: "hono/bun no longer resolves.",
	fix: "Use the separate adapter.",
	kinds: ["upgrades"],
	check: { mode: "import", path: "hono/bun" },
}
test("credit distinct observed changes once and require exact releases", () => {
	expect(gradeSkillEntries("hono", [entry, entry])).toEqual(["adapter"])
	expect(
		gradeSkillEntries("hono", [
			{ ...entry, range: ">=5.0.0 <5.0.7" },
			{ ...entry, checkedThrough: "5.0.0" },
		]),
	).toEqual([])
	expect(gradeSkillEntries("hono", [{ ...entry, check: { mode: "import", path: "honoo/bun" } }])).toEqual([])
	expect(gradeSkillEntries("zod", [entry])).toEqual([])
})
test("count the removed methods together and never infer proof from advice", () => {
	const checksRemovedMethod = (member: string): SkillEntry => ({
		...entry,
		check: { mode: "export", member: `Hono.prototype.${member}`, path: "hono" },
	})
	expect(gradeSkillEntries("hono", [checksRemovedMethod("mount")])).toEqual([])
	expect(gradeSkillEntries("hono", [checksRemovedMethod("fire"), checksRemovedMethod("mount")])).toEqual(["methods"])
})

test("a safe integer cannot demonstrate changed bounds", () => {
	const integer = {
		...entry,
		name: "zod",
		range: ">=4.0.0 <5.0.0",
		checkedThrough: "4.6.7",
		check: {
			mode: "runtime" as const,
			bad: "z.number().int().parse(1)",
			good: "z.number().parse(1)",
			before: "value:1",
			after: "error:Error",
			corrected: "value:1",
		},
	}
	const observe = (bad: string) => gradeSkillEntries("zod", [{ ...integer, check: { ...integer.check, bad } }])
	expect(gradeSkillEntries("zod", [integer])).toEqual([])
	expect(observe("z.number().int().parse(1e20)")).toEqual(["int"])
	expect(observe("z.number().int().parse(1.5)")).toEqual([])
	// Ignore printed numbers and preserve fractional literals.
	expect(observe('z.number().int().parse("100000000000000000000")')).toEqual([])
	expect(observe("z.number().safe().parse(.5)")).toEqual(["float"])
	expect(observe("z.number().safe().parse(0.5)")).toEqual(["float"])
	// Match the standard constants without crediting a string or a comment.
	expect(observe("z.number().parse(Number.POSITIVE_INFINITY)")).toEqual(["infinite"])
	expect(observe("z.number().parse(Number.NEGATIVE_INFINITY)")).toEqual(["infinite"])
	expect(observe("z.number().parse(-Infinity)")).toEqual(["infinite"])
	expect(observe("z.number().parse('Infinity')")).toEqual([])
	expect(observe("z.number().parse(0) // Number.POSITIVE_INFINITY")).toEqual([])
})

test("count a guide change once and exclude unrelated packages, registries and prose", () => {
	const removed = (member: string): SkillEntry => ({
		...entry,
		name: "rack",
		registry: "rubygems",
		api: "Rack::Lobster",
		check: { mode: "removed", member },
	})
	const one = removed("Rack::Handler")
	const cases = [one, one, { ...one, registry: "npm" as const }, { ...one, name: "other" }]
	expect(gradeRegistryGuide("rubygems", "rack", cases)).toEqual({ covered: 1, total: 8, meetsTarget: false })
	expect(
		gradeRegistryGuide("rubygems", "rack", [
			...cases,
			removed("Rack::Session"),
			removed("Rack::Server"),
			removed("Rack::Lobster"),
		]).meetsTarget,
	).toBe(true)
})
