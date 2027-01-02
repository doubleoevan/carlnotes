// a Scan's Resource rows: the insert by canonical url, the new notes of a stored page about a major version, and the
// page bodies the ingesters already fetched

import { AsyncLocalStorage } from "node:async_hooks"
import { db } from "@carlnotes/db"
import { resources } from "@carlnotes/db/schema/scans"
import { deleteStoredObject, toResourceContentKey, uploadResourceContent } from "@carlnotes/db/store"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, sql } from "drizzle-orm"
import type { FetchedBody, IngestedResource } from "./ingester"

// Leave database connections for other stages while uploads finish.
const BODY_STORE_CONCURRENCY = 5

// Isolate temporary Resource IDs from other ingests using the same database.
const resourceInsertIds = new AsyncLocalStorage<string[]>()

/** Track this run's planned IDs even if an ingest throws before returning links. */
export function trackResourceInserts<Result>(ids: string[], ingest: () => Promise<Result>): Promise<Result> {
	return resourceInsertIds.run(ids, ingest)
}

/**
 * Inserts Resources by canonical url and returns each one's id and url. A url already stored keeps every field.
 */
export async function insertResources(
	newResources: (typeof resources.$inferInsert)[],
): Promise<{ id: string; url: string }[]> {
	// A conflict keeps the existing ID, so the run cannot claim an older or concurrent insert.
	const trackedIds = resourceInsertIds.getStore()
	const rows = trackedIds
		? newResources.map((resource) => {
				const id = crypto.randomUUID()
				trackedIds.push(id)
				return { ...resource, id }
			})
		: newResources
	// a stored url's update sets the url to itself only, so the existing row's id comes back beside the new ones
	return db
		.insert(resources)
		.values(rows)
		.onConflictDoUpdate({ target: resources.url, set: { url: sql`excluded.url` } })
		.returning({ id: resources.id, url: resources.url })
}

/**
 * Writes the title and the notes of each page about a major version. A changed page loses its embedding, because the
 * embedding is of the earlier text.
 */
export async function updateReleasePages(ingestedResources: IngestedResource[]): Promise<void> {
	// a page of the last Scan has no new text
	const releasePages = ingestedResources.filter(({ packageRelease, fetchedBody }) => packageRelease && fetchedBody)

	// update a page only if its title or its notes changed
	await Promise.all(
		releasePages.map(({ url, title, snippet }) =>
			db
				.update(resources)
				.set({ title, snippet, embedding: null })
				.where(
					and(
						eq(resources.url, url),
						sql`(${resources.title}, ${resources.snippet}) is distinct from (${title}, ${snippet})`,
					),
				),
		),
	)
}

/**
 * Stores the bodies the ingesters already fetched.
 */
export async function storeFetchedBodies(
	ingestedResources: IngestedResource[],
	idByUrl: Map<string, string>,
): Promise<void> {
	const resourceBodies = ingestedResources.flatMap((resource) => {
		const resourceId = idByUrl.get(resource.url)
		return resource.fetchedBody && resourceId ? [{ resourceId, fetchedBody: resource.fetchedBody }] : []
	})
	await runWithConcurrency(resourceBodies, BODY_STORE_CONCURRENCY, ({ resourceId, fetchedBody }) =>
		storeFetchedBody(resourceId, fetchedBody),
	)
}

/**
 * Writes one Resource's fetched body to object storage and saves what the review's reuse rule reads. A failed write is
 * reported, and the Resource keeps no content key.
 */
export async function storeFetchedBody(resourceId: string, fetchedBody: FetchedBody): Promise<void> {
	try {
		const { contentKey, bytes } = await uploadResourceContent(resourceId, fetchedBody.markdown)
		await db
			.update(resources)
			.set({
				contentKey,
				contentBytes: bytes,
				etag: fetchedBody.etag,
				lastModified: fetchedBody.lastModified,
				fetchedAt: new Date(),
			})
			.where(eq(resources.id, resourceId))
	} catch (error) {
		// the row keeps content_key unset, so nothing points at a half-written object, and review refetches
		console.error(`object-storage write failed for ingested resource ${resourceId}`, error)
		reportError(error, "object-storage", { resourceId, operation: "write" })
		await deleteStoredObject(toResourceContentKey(resourceId))
	}
}
