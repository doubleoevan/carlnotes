import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"

/**
 * Returns the script without each chapter whose audio was not recorded and without the turns recorded with it.
 */
export function toRecordedPodcastEpisodeScript(
	podcastEpisodeScript: PodcastEpisodeScript,
	recordedChapterPositions: number[],
): PodcastEpisodeScript {
	// keep each recorded chapter, and a segment's transition only if the segment's first chapter was recorded.
	// the count of the chapters before a segment is the position of the segment's first chapter
	const isChapterRecorded = (position: number): boolean => recordedChapterPositions.includes(position)
	let chapterCount = 0
	const recordedSegments = podcastEpisodeScript.segments.map((segment) => {
		const recordedSegment = {
			transition: isChapterRecorded(chapterCount) ? segment.transition : [],
			chapters: segment.chapters.filter((_, i) => isChapterRecorded(chapterCount + i)),
		}
		chapterCount += segment.chapters.length
		return recordedSegment
	})

	// keep the cold open only if the first chapter was recorded, and the sign-off only if the last chapter was recorded
	const lastPosition = chapterCount - 1
	return {
		coldOpen: isChapterRecorded(0) ? podcastEpisodeScript.coldOpen : [],
		segments: recordedSegments.filter((segment) => segment.chapters.length > 0),
		signOff: isChapterRecorded(lastPosition) ? podcastEpisodeScript.signOff : [],
	}
}

// where one part starts and ends in the audio
type PartTime = { startSeconds: number; endSeconds: number }

/**
 * Returns the script with each inspection chapter's parts given their times in the audio, in the chapters' order. A
 * script with no part times is returned as it is.
 */
export function toTimedPartsScript(
	podcastEpisodeScript: PodcastEpisodeScript,
	partTimes: PartTime[][] | undefined,
): PodcastEpisodeScript {
	// a Scan's encode times no part
	if (!partTimes) {
		return podcastEpisodeScript
	}

	// each chapter's parts in order with their times, counting the chapters before each segment
	let chapterCount = 0
	const segments = podcastEpisodeScript.segments.map((segment) => {
		const chapters = segment.chapters.map((chapter, i) => {
			// a chapter with no parts is left as it is
			const chapterPartTimes = partTimes[chapterCount + i] ?? []
			const parts = chapter.parts?.map((part, partIndex) => ({ ...part, ...chapterPartTimes[partIndex] }))
			return parts ? { ...chapter, parts } : chapter
		})

		// the next segment's chapters count from after this one's
		chapterCount += segment.chapters.length
		return { ...segment, chapters }
	})
	return { ...podcastEpisodeScript, segments }
}
