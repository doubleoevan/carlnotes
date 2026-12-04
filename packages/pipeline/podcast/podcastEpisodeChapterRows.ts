import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import type { DbTransaction } from "@carlnotes/db"
import type { podcastEpisodeChapters } from "@carlnotes/db/schema/podcast"
import { findings } from "@carlnotes/db/schema/scans"
import { inArray } from "drizzle-orm"
import type { PublishPodcastEpisodeOptions } from "./publishPodcastEpisode"

// the chapter rows of a publish. each script chapter with its Finding's Resource and source url, and its times
export async function toPodcastEpisodeChapterRows({
	transaction,
	podcastEpisodeId,
	podcastEpisodeScript,
	plannedFindings: selectedFindings,
	encodedPodcastEpisode,
}: Pick<PublishPodcastEpisodeOptions, "podcastEpisodeId" | "plannedFindings" | "encodedPodcastEpisode"> & {
	transaction: DbTransaction
	podcastEpisodeScript: PodcastEpisodeScript
}): Promise<(typeof podcastEpisodeChapters.$inferInsert)[]> {
	// the script's chapters in order
	const scriptChapters = podcastEpisodeScript.segments.flatMap((segment) => segment.chapters)

	// Hold surviving Findings through the chapter insert. A chapter already filtered out keeps its Resource.
	const selectedFindingIds = selectedFindings.map(({ findingId }) => findingId)
	const keptFindingRows = await transaction
		.select({ id: findings.id })
		.from(findings)
		.where(inArray(findings.id, selectedFindingIds))
		.for("key share")
	const keptFindingIds = new Set(keptFindingRows.map((keptFindingRow) => keptFindingRow.id))

	return scriptChapters.flatMap((scriptChapter, position) => {
		// a chapter needs the Finding that it was planned from and the times that its audio plays at
		const selectedFinding = selectedFindings.find(({ findingId }) => findingId === scriptChapter.findingId)
		const chapterTime = encodedPodcastEpisode.chapterTimes[position]
		if (!selectedFinding || !chapterTime) {
			return []
		}
		return [
			{
				podcastEpisodeId,
				position,
				findingId: keptFindingIds.has(selectedFinding.findingId) ? selectedFinding.findingId : null,
				resourceId: selectedFinding.resourceId,
				title: scriptChapter.title,
				sourceUrl: selectedFinding.sourceUrl,
				...chapterTime,
			},
		]
	})
}
