// titles the untitled Inspection Findings of every inspection Topic, up to 100 a call, and prints how many it titled
// and what the calls cost. run it with bun run inspection-findings:backfill-titles, which runs under doppler. a title
// that fails its checks stays null, and the Topic's next Inspection tries it again
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import {
	loadTitleBackfillPage,
	PLATFORM_PAID_PUBLIC_INSPECTION_FINDING,
} from "@carlnotes/pipeline/inspections/inspectionTitleBackfill"
import {
	TITLE_BATCH_SIZE,
	writeInspectionFindingTitles,
} from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { and, eq, gt, isNull } from "drizzle-orm"

const TOPIC_PAGE_SIZE = 100

// Skip Topics with no untitled Findings the platform may read.
function loadTopicPage(afterId?: string) {
	return db
		.selectDistinct({ id: topics.id, inspectionKind: topics.inspectionKind })
		.from(topics)
		.innerJoin(inspectionFindings, eq(inspectionFindings.topicId, topics.id))
		.where(
			and(
				isNull(inspectionFindings.title),
				PLATFORM_PAID_PUBLIC_INSPECTION_FINDING,
				afterId === undefined ? undefined : gt(topics.id, afterId),
			),
		)
		.orderBy(topics.id)
		.limit(TOPIC_PAGE_SIZE)
}

// each Topic's calls, and a Topic whose call throws is counted and left for another run
let titledCount = 0
let totalCostDollars = 0
let failedTopicCount = 0
let topicCount = 0
let lastTopicId: string | undefined
// Read the next page only after the previous page has settled.
while (true) {
	const topicPage = await loadTopicPage(lastTopicId)
	const lastTopic = topicPage.at(-1)
	if (!lastTopic) {
		break
	}
	// Advance even if an entire page fails or yields no usable title.
	topicCount += topicPage.length
	lastTopicId = lastTopic.id
	const findingsByTopic = await loadTitleBackfillPage(topicPage.map(({ id }) => id))
	// Keep a provider failure on one Topic from stopping the page.
	for (const { id: topicId, inspectionKind } of topicPage) {
		let findingBatch = findingsByTopic.get(topicId)
		if (!inspectionKind || !findingBatch) {
			continue
		}
		// Advance past every attempted Finding. An invalid title stays eligible on the next run.
		let savedTitleCount = 0
		const untitledCount = findingBatch[0]?.total ?? 0
		try {
			while (findingBatch?.length) {
				const result = await writeInspectionFindingTitles({
					topicId,
					inspectionKind,
					backfillFindings: findingBatch,
					// Keep completed writes even if a later batch fails.
					reportSavedBatch: (savedBatch) => {
						titledCount += savedBatch.titledCount
						totalCostDollars += savedBatch.dollars
					},
				})
				// Stop at a partial batch or a call that could not save a title.
				savedTitleCount += result.titledCount
				const lastFinding = findingBatch.at(-1)
				if (!lastFinding || findingBatch.length < TITLE_BATCH_SIZE || !result.titledCount) {
					break
				}
				// Fetch only the continuation for a full batch.
				findingBatch = (await loadTitleBackfillPage([topicId], lastFinding)).get(topicId)
			}
			console.log(
				`${topicId}: titled ${savedTitleCount}, left ${Math.max(0, untitledCount - savedTitleCount)} untitled`,
			)
		} catch {
			// Contain a failed call to its Topic and keep the cost of completed batches.
			failedTopicCount++
			console.error("Could not title an inspection. No finding details logged.")
		}
	}
}

// the totals, and a failure if any Topic failed
console.log(
	`inspection finding titles backfill: ${topicCount} topics, ${titledCount} titled, $${totalCostDollars.toFixed(4)}, ${failedTopicCount} failed`,
)
process.exit(failedTopicCount > 0 ? 1 : 0)
