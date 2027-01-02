import { expect, test } from "bun:test"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { gradeListedChanges, gradeRegistryGuide } from "./gradeRegistryGuides"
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

test("a Go module passes with changes of its API and never with a minimum Go version alone", () => {
	// Write one entry for a minimum Go version and one for each changed operation.
	const toGoEntry = (name: string, check: SkillEntry["check"]): SkillEntry => ({
		...entry,
		registry: "go",
		name,
		check,
	})
	const minimumCheck = { mode: "minimum" as const, minimum: "1.26" }
	const toCallCheck = (bad: string): SkillEntry["check"] => ({
		mode: "example",
		bad,
		good: bad,
		before: "value:1",
		after: "value:2",
		corrected: "value:1",
	})
	const redisModule = "github.com/redis/go-redis/v9"
	const redisEntries = [
		'pkg.NewClient(&pkg.Options{Addr: "localhost:1"}).WaitAOF',
		'pkg.NewClient(&pkg.Options{Addr: "localhost:1"}).Options().ReadTimeout',
		'pkg.ParseURL("redis://localhost:1?pool_size=-1")',
	].map((bad) => toGoEntry(redisModule, toCallCheck(bad)))

	// Expect half of the six changes to pass, and two of them to miss.
	expect(gradeRegistryGuide("go", redisModule, redisEntries)).toEqual({ covered: 3, total: 6, meetsTarget: true })
	expect(gradeRegistryGuide("go", redisModule, redisEntries.slice(1)).meetsTarget).toBe(false)

	// Expect no module to pass with its minimum Go version alone.
	for (const name of [
		redisModule,
		"github.com/prometheus/client_golang",
		"github.com/confluentinc/confluent-kafka-go/v2",
	]) {
		expect(gradeRegistryGuide("go", name, [toGoEntry(name, minimumCheck)])).toMatchObject({
			covered: 0,
			meetsTarget: false,
		})
	}
})

test("the listed changes name the fixes that callers notice, leave out internals and name a needed argument", () => {
	const kafkaModule = { registry: "go", name: "github.com/confluentinc/confluent-kafka-go/v2", provenEntries: [] }
	const kafkaLines = [
		"Error.IsTimeout returns true for ErrMsgTimedOut",
		"Schema Registry errors keep their HTTP status",
		"Consumer.Close returns an error after a fatal error",
	]
	expect(gradeListedChanges({ ...kafkaModule, listedLines: kafkaLines })).toEqual([])
	expect(gradeListedChanges({ ...kafkaModule, listedLines: kafkaLines.slice(1) })).toEqual([
		"No listed change matches /ErrMsgTimedOut/",
	])

	// Read the advice of the proved entries of Hono.
	const honoGuide = { registry: "npm", name: "hono", listedLines: ["Permissions-Policy has () for none"] }
	const toRouteEntry = (fix: string): SkillEntry => ({ ...entry, api: "HonoRequest.prototype.routePath", fix })
	const exactEntry = toRouteEntry("Use routePath(c, -1) in hono/route after next.")
	expect(gradeListedChanges({ ...honoGuide, provenEntries: [exactEntry] })).toEqual([])
	expect(
		gradeListedChanges({ ...honoGuide, provenEntries: [toRouteEntry("Use routePath() in hono/route.")] }),
	).toHaveLength(1)
	expect(
		gradeListedChanges({
			...honoGuide,
			listedLines: [...honoGuide.listedLines, "node.vC[0] says if a node is rendered"],
			provenEntries: [exactEntry],
		}),
	).toHaveLength(1)
	// Expect no rule for a package without one.
	expect(gradeListedChanges({ registry: "rubygems", name: "rack", listedLines: [], provenEntries: [] })).toEqual([])
})
