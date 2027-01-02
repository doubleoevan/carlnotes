// scan estimate read tests: the ten latest succeeded Scans that were not stopped, each with what it led to, and the
// owner's other Topics read only for a Topic that has none
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { loadScanEstimateCents } from "./scanEstimates"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

test("a Topic's estimate averages its ten latest succeeded Scans that were not stopped", async () => {
	// ten Scans that cost $3.50 in all, newest first
	const costDollars = ["0.10", "0.20", "0.30", "0.40", "0.50", "0.60", "0.70", "0.20", "0.30", "0.20"]
	const sentQueries = stubConnectionPool(() => costDollars.map((cost) => ["topic-1", cost]))
	const estimateCents = await loadScanEstimateCents([{ id: "topic-1", ownerId: "owner-1" }])
	expect(estimateCents.get("topic-1")).toBe(35)

	// one read, because the Topic has Scans of its own
	expect(sentQueries).toHaveLength(1)
	const [{ text, values } = { text: "", values: [] }] = sentQueries

	// the succeeded Scans that were not stopped
	expect(text).toContain('"scans"."status" = $')
	expect(values).toContain("succeeded")
	expect(text).toContain('"scans"."stopped_at" is null')

	// the ten newest of the Topic, each with its Podcast Episode and film
	expect(text).toContain("cross join lateral")
	expect(text).toContain('order by "scans"."started_at" desc limit')
	expect(text).toContain('row_number() over (partition by "topics"."id" order by "latest_scans"."started_at" desc)')
	expect(text).toContain('"scan_rank" <= $')
	expect(values).toContain(10)
	expect(text).toContain('left join "topic_videos" on "topic_videos"."episode_id" = "episodes"."id"')
})

test("a new Topic reads its owner's other Topics, and an owner's first Topic the default", async () => {
	// no Topic has a Scan of its own, and only the first owner has Scans on other Topics
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('partition by "topics"."owner_id"')
			? [
					["owner-1", "0.20"],
					["owner-1", "0.36"],
				]
			: [],
	)
	const estimateCents = await loadScanEstimateCents([
		{ id: "new-topic", ownerId: "owner-1" },
		{ id: "first-topic", ownerId: "owner-2" },
	])
	expect(estimateCents.get("new-topic")).toBe(28)
	expect(estimateCents.get("first-topic")).toBe(138)

	// the owners' read asks for both owners
	expect(sentQueries).toHaveLength(2)
	expect(sentQueries[1]?.values).toEqual(expect.arrayContaining(["owner-1", "owner-2"]))
})
