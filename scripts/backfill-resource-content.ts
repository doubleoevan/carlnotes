// one-time backfill: move existing resources.content from postgres into object storage.
// idempotent, a resource that already has a content_key is skipped, so it can be re-run.
// run under doppler after the migration: doppler run -- bun scripts/backfill-resource-content.ts

import { db } from "@carlnotes/db"
import { resources } from "@carlnotes/db/schema/scans"
import { uploadResourceContent } from "@carlnotes/db/store"
import { and, count, eq, gt, isNotNull, isNull } from "drizzle-orm"

const CONTENT_PAGE_SIZE = 50
const needsContentUpload = and(isNotNull(resources.content), isNull(resources.contentKey))

// Bound the Markdown in memory and advance even past an empty or failed upload.
function loadContentPage(afterId?: string) {
	return db
		.select({ id: resources.id, content: resources.content })
		.from(resources)
		.where(and(needsContentUpload, afterId === undefined ? undefined : gt(resources.id, afterId)))
		.orderBy(resources.id)
		.limit(CONTENT_PAGE_SIZE)
}

// upload the content of each resource that has no key yet and write its key and size, reporting progress
async function backfill(): Promise<void> {
	// Count the initial backlog for both progress messages.
	const [backlog] = await db.select({ resourceCount: count() }).from(resources).where(needsContentUpload)
	const resourceCount = backlog?.resourceCount ?? 0
	console.log(`backfilling ${resourceCount} resources`)
	let uploadedResourceCount = 0
	let lastResourceId: string | undefined

	// Upload one page at a time.
	while (true) {
		const resourcePage = await loadContentPage(lastResourceId)
		const lastResource = resourcePage.at(-1)
		if (!lastResource) {
			break
		}
		lastResourceId = lastResource.id
		for (const resource of resourcePage) {
			// skip a row with no content to upload
			if (!resource.content) {
				continue
			}

			// upload the content, then record its content key and size in bytes on the row
			try {
				const storedContent = await uploadResourceContent(resource.id, resource.content)
				await db
					.update(resources)
					.set({ contentKey: storedContent.contentKey, contentBytes: storedContent.bytes })
					.where(eq(resources.id, resource.id))
				// count the successful backfill
				uploadedResourceCount++
			} catch (error) {
				// one bad row is logged and skipped, so the whole run isn't lost
				console.error(`backfill failed for resource ${resource.id}`, error)
			}
		}
	}
	console.log(`backfilled ${uploadedResourceCount}/${resourceCount} resources`)
}

await backfill()
process.exit(0)
