// Fills existing film posters in bounded pages without changing the film or its render version.
import { db } from "@carlnotes/db"
import { topicVideos } from "@carlnotes/db/schema/podcast"
import { fillTopicVideoImageSizes } from "@carlnotes/pipeline/topicVideo/topicVideoImageSizes"
import { and, asc, gt, isNotNull } from "drizzle-orm"

let cursor = ""
let films = 0
let written = 0
let failed = 0
while (true) {
	// The immutable id advances even when a poster cannot be read, so other films still finish.
	const rows = await db
		.select({ id: topicVideos.id, episodeId: topicVideos.podcastEpisodeId, hash: topicVideos.imageHash })
		.from(topicVideos)
		.where(and(isNotNull(topicVideos.imageHash), gt(topicVideos.id, cursor)))
		.orderBy(asc(topicVideos.id))
		.limit(50)
	if (!rows.length) {
		break
	}
	for (const row of rows) {
		cursor = row.id
		if (!row.hash) {
			continue
		}
		films++
		try {
			written += await fillTopicVideoImageSizes(row.episodeId, row.hash)
		} catch (error) {
			failed++
			console.error("Film poster sizes failed", row.episodeId, error instanceof Error ? error.name : "error")
		}
	}
}
console.log(JSON.stringify({ films, written, failed }))
process.exitCode = failed ? 1 : 0
