// the last-read lookup's test cases against a stubbed connection pool
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { loadSourceLastReadAt } from "./sourceLastRead"

// put the real connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// the stored ingest results are an object whose sources array lists each Source's result
test("loadSourceLastReadAt matches an ok result inside the stored sources array", async () => {
	const startedAt = new Date("2026-12-20T12:00:00Z")
	const sentQueries = stubConnectionPool(() => [[startedAt.toISOString()]])
	expect(await loadSourceLastReadAt({ topicId: "topic-1", sourceId: "source-1" })).toEqual(startedAt)

	// the query reads the topic's succeeded Scans, newest first, by containment of the stored shape
	const [sentQuery] = sentQueries
	expect(sentQuery?.text).toContain('"ingest_source_results" @> $')
	expect(sentQuery?.text).toContain('order by "scans"."started_at" desc')
	expect(sentQuery?.values).toContain(JSON.stringify({ sources: [{ sourceId: "source-1", status: "ok" }] }))
	expect(sentQuery?.values).toContain("succeeded")
})

// a Source that never read without failing has no last read
test("loadSourceLastReadAt returns null if no Scan matches", async () => {
	stubConnectionPool()
	expect(await loadSourceLastReadAt({ topicId: "topic-1", sourceId: "source-1" })).toBeNull()
})
