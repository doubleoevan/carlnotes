import type { PodcastEpisodeChapterScript } from "@carlnotes/contracts/payloads"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import type { DbTransaction } from "@carlnotes/db"
import type { podcastEpisodeChapters } from "@carlnotes/db/schema/podcast"
import { findings } from "@carlnotes/db/schema/scans"
import { inArray } from "drizzle-orm"
import type { PublishPodcastEpisodeOptions } from "./publishPodcastEpisode"

// an inspection podcast episode's chapter sources: each finding chapter's GitHub permalink by its Inspection Finding.
// the architecture chapter names no lines, so it links nothing
export type InspectionChapterSources = { findingUrls: Record<string, string> }

// a chapter row as a publish inserts it
type PodcastEpisodeChapterRow = typeof podcastEpisodeChapters.$inferInsert

// the chapter rows of a publish. each script chapter with its Finding's Resource and source url, or an inspection
// chapter with its Inspection Finding and GitHub url, and its times
export async function toPodcastEpisodeChapterRows({
	transaction,
	podcastEpisodeId,
	podcastEpisodeScript,
	plannedFindings: selectedFindings,
	encodedPodcastEpisode,
	inspectionChapterSources,
}: Pick<
	PublishPodcastEpisodeOptions,
	"podcastEpisodeId" | "plannedFindings" | "encodedPodcastEpisode" | "inspectionChapterSources"
> & {
	transaction: DbTransaction
	podcastEpisodeScript: PodcastEpisodeScript
}): Promise<PodcastEpisodeChapterRow[]> {
	// the script's chapters in order
	const scriptChapters = podcastEpisodeScript.segments.flatMap((segment) => segment.chapters)

	// Hold surviving Findings through the chapter insert. A chapter already filtered out keeps its Resource.
	const selectedFindingIds = selectedFindings.map((selectedFinding) => selectedFinding.findingId)
	const keptFindingRows = selectedFindingIds.length
		? await transaction
				.select({ id: findings.id })
				.from(findings)
				.where(inArray(findings.id, selectedFindingIds))
				.for("key share")
		: []

	// the Findings still kept, which a Scan's chapter names
	const keptFindingIds = new Set(keptFindingRows.map((keptFindingRow) => keptFindingRow.id))

	return scriptChapters.flatMap((scriptChapter, position) => {
		// an inspection chapter names no Finding and no Resource
		const chapterTime = encodedPodcastEpisode.chapterTimes[position]
		if (scriptChapter.chapterKind && inspectionChapterSources && chapterTime) {
			const inspectionChapterRow = toInspectionChapterRow(scriptChapter, inspectionChapterSources)
			return [{ podcastEpisodeId, position, ...inspectionChapterRow, ...chapterTime }]
		}

		// a chapter needs the Finding that it was planned from and the times that its audio plays at
		const selectedFinding = selectedFindings.find(({ findingId }) => findingId === scriptChapter.findingId)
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

// an inspection chapter's Inspection Finding, its title, and its GitHub permalink, or an empty url for a chapter that
// names no lines
function toInspectionChapterRow(
	{ title, inspectionFindingId }: PodcastEpisodeChapterScript,
	{ findingUrls }: InspectionChapterSources,
): Pick<PodcastEpisodeChapterRow, "inspectionFindingId" | "title" | "sourceUrl"> {
	const sourceUrl = (inspectionFindingId && findingUrls[inspectionFindingId]) || ""
	return { inspectionFindingId: inspectionFindingId ?? null, title, sourceUrl }
}
