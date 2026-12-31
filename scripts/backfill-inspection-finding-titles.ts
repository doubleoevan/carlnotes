// titles the untitled Inspection Findings of every inspection Topic, up to 100 a call, and prints how many it titled
// and what the calls cost. run it with bun run inspection-findings:backfill-titles, which runs under doppler. a title
// that fails its checks stays null, and the Topic's next Inspection tries it again
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { writeInspectionFindingTitles } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { eq, isNull } from "drizzle-orm"

// the inspection Topics with an untitled finding
const topicRows = await db
	.selectDistinct({ id: topics.id, inspectionKind: topics.inspectionKind })
	.from(topics)
	.innerJoin(inspectionFindings, eq(inspectionFindings.topicId, topics.id))
	.where(isNull(inspectionFindings.title))

// each Topic's calls, and a Topic whose call throws is counted and left for another run
let titledCount = 0
let dollars = 0
let failedTopicCount = 0
for (const { id: topicId, inspectionKind } of topicRows) {
	// a finding's Topic always has an inspection kind
	if (!inspectionKind) {
		continue
	}
	try {
		// the Topic's titles, with each saved batch in the totals even if a later one fails
		const writeTitlesResult = await writeInspectionFindingTitles({
			topicId,
			inspectionKind,
			isBackfill: true,
			reportSavedBatch: (savedBatch) => {
				titledCount += savedBatch.titledCount
				dollars += savedBatch.dollars
			},
		})

		// the Topic's count, and how many it left untitled
		const stillUntitledCount = writeTitlesResult.untitledCount - writeTitlesResult.titledCount
		console.log(`${topicId}: titled ${writeTitlesResult.titledCount}, left ${stillUntitledCount} untitled`)
	} catch {
		failedTopicCount += 1
		console.error("Could not title an inspection. No finding details logged.")
	}
}

// the totals, and a failure if any Topic failed
console.log(
	`inspection finding titles backfill: ${topicRows.length} topics, ${titledCount} titled, $${dollars.toFixed(4)}, ${failedTopicCount} failed`,
)
process.exit(failedTopicCount > 0 ? 1 : 0)
