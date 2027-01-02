import { expect, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import { insertResources, storeFetchedBodies, trackResourceInserts } from "./storeResources"

test("store fetched bodies with up to five upload and update pairs at once", async () => {
	// Hold each upload for one turn to count concurrent writes.
	let active = 0
	let peak = 0
	const upload = spyOn(store, "uploadResourceContent").mockImplementation(async (id, markdown) => {
		peak = Math.max(peak, ++active)
		await Promise.resolve()
		active--
		return { contentKey: id, bytes: markdown.length }
	})
	// Pair each successful upload with a Resource update.
	const queries = stubConnectionPool()
	try {
		const pages = Array.from({ length: 50 }, (_, index) => ({
			url: "https://example.org/" + index,
			kind: "read" as const,
			fetchedBody: { markdown: "body", etag: null, lastModified: null },
		}))
		await storeFetchedBodies(pages, new Map(pages.map(({ url }) => [url, url])))
		expect(peak).toBe(5)
		expect(queries).toHaveLength(pages.length)
	} finally {
		// Restore the real storage and database modules.
		upload.mockRestore()
		restoreConnectionPool()
	}
})

test("a failed links smoke can only clean up its own insert IDs", async () => {
	// Return a conflicting Resource's ID instead of the smoke's candidate.
	const queries = stubConnectionPool(() => [["existing", "https://old.test"]])
	const ids: string[] = []
	try {
		const attempted = trackResourceInserts(ids, async () => {
			await insertResources([{ url: "https://old.test", kind: "read" }])
			throw new Error("interrupted")
		})
		// Insert another Resource on the same connection pool outside the smoke.
		await insertResources([{ url: "https://other.test", kind: "read" }])
		await expect(attempted).rejects.toThrow("interrupted")
		// Exclude a conflict's returned id and the unrelated insert.
		expect(ids).toHaveLength(1)
		expect(ids).not.toContain("existing")
		expect(queries[0]?.values).toContain(ids[0])
		expect(queries[1]?.values).not.toContain(ids[0])
	} finally {
		restoreConnectionPool()
	}
})
