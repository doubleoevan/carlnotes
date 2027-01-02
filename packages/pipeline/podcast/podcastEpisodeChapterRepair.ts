import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { PODCAST_EPISODE_DESCRIPTION_MAX_CHARS, PODCAST_EPISODE_TITLE_MAX_CHARS } from "@carlnotes/contracts/podcast"
import { type GeneratePodcastEpisodeSegmentOptions, writeCheckedScriptDraft } from "./generatePodcastEpisodeScript"
import { toChapterRejection, toCopiedPassage, toRemainingChapter } from "./podcastEpisodeChapterChecks"
import {
	createPodcastEpisodeSegmentCheck,
	MAX_CHAPTER_TITLE_CHARS,
	type PodcastEpisodeFinding,
	type PodcastEpisodeSegment,
	RejectedScriptError,
	type ToCheckedPodcastEpisodeSegmentOptions,
	toClippedText,
	toPodcastEpisodeScript,
} from "./podcastEpisodeScript"

import type { PodcastSegmentProgress } from "./podcastSegmentDraft"

type WriteSegmentDraft = (request: GeneratePodcastEpisodeSegmentOptions) => Promise<PodcastEpisodeSegment>
type SegmentChapter = PodcastEpisodeSegment["chapters"][number]

/**
 * Retries the segment, then rewrites each missing or copied chapter once while time allows.
 */
export async function writeCheckedPodcastEpisodeSegment(
	request: GeneratePodcastEpisodeSegmentOptions,
	writeDraft: WriteSegmentDraft,
	segmentSharedComments?: ToCheckedPodcastEpisodeSegmentOptions["segmentSharedComments"],
	progress?: PodcastSegmentProgress,
): Promise<PodcastEpisodeSegment> {
	const { outline, segmentIndex, podcastEpisodeFindings } = request
	const previous = new Map(progress?.draft?.earlierChapters.map((chapter) => [chapter.findingId, chapter]))
	const checkSegment = createPodcastEpisodeSegmentCheck(previous)
	const plannedChapters = outline.segments[segmentIndex]?.chapters ?? []
	const finishDraft = async (
		draft: PodcastEpisodeSegment,
		isLastScriptDraft: boolean,
	): Promise<PodcastEpisodeSegment> => {
		// Carry forward valid sentences from earlier attempts, even after an activity restart.
		if (isLastScriptDraft && progress && !progress.draft) {
			progress.draft = { segment: draft, earlierChapters: [...previous.values()], replacements: [] }
			await progress.save(progress.draft)
		}
		const segment = isLastScriptDraft ? await repairChapters(request, draft, writeDraft, progress) : draft
		const checkedSegment = checkSegment({
			segment,
			outline,
			segmentIndex,
			podcastEpisodeFindings,
			segmentSharedComments,
			isLastScriptDraft,
		})
		// carry omissions to the activity that stores all segments together
		const leftOutChapterCount = plannedChapters.length - checkedSegment.chapters.length
		return leftOutChapterCount > 0 ? { ...checkedSegment, leftOutChapterCount } : checkedSegment
	}
	// Skip paid drafts once the final one and its fallback chapters are durable.
	if (progress?.draft) {
		return finishDraft(progress.draft.segment, true)
	}
	return writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) =>
		finishDraft(await writeDraft({ ...request, rejectionReason }), isLastScriptDraft),
	)
}

async function repairChapters(
	request: GeneratePodcastEpisodeSegmentOptions,
	draft: PodcastEpisodeSegment,
	writeDraft: WriteSegmentDraft,
	progress?: PodcastSegmentProgress,
): Promise<PodcastEpisodeSegment> {
	const { outline, segmentIndex, podcastEpisodeFindings } = request
	const plannedSegment = outline.segments[segmentIndex]
	if (!plannedSegment) {
		throw new RejectedScriptError("missing segment in episode outline")
	}
	// Keep the outline order when mixing original and repaired chapters.
	const chapters: SegmentChapter[] = []
	for (const plannedChapter of plannedSegment.chapters) {
		// limit the work to one call per planned Finding, even for duplicate replies
		const { findingId } = plannedChapter
		const finding = podcastEpisodeFindings.find((candidate) => candidate.findingId === findingId)
		if (!finding) {
			continue
		}
		// keep a valid chapter without asking the writer to repeat it
		const chapterDrafts = draft.chapters.filter((chapter) => chapter.findingId === findingId)
		const cleanChapter = chapterDrafts.find((chapter) => !toChapterRejection(chapter, finding))
		if (cleanChapter) {
			chapters.push(cleanChapter)
			continue
		}
		// give the writer a single numbered Finding and only its own shared comments
		const originalChapter = chapterDrafts[0]
		const singleChapterSegment = { ...plannedSegment, chapters: [plannedChapter] }
		const replacementChapter = await resumeChapterRewrite(
			progress,
			findingId,
			{
				...request,
				segmentIndex: 0,
				outline: { ...outline, segments: [singleChapterSegment] },
				podcastEpisodeFindings: [finding],
				sharedComments: request.sharedComments?.filter((comment) => comment.findingId === findingId),
				isChapterRewrite: true,
				copiedPassage: originalChapter ? toCopiedPassage(originalChapter.turns, finding)?.slice(0, 512) : undefined,
				rejectionReason: originalChapter
					? toChapterRejection(
							{ ...originalChapter, title: toClippedText(originalChapter.title, MAX_CHAPTER_TITLE_CHARS) },
							finding,
						)
					: undefined,
			},
			writeDraft,
		)

		// prefer the final exchange to earlier drafts when both need trimming
		const checkedChapter = chooseChapter(chapterDrafts, replacementChapter, finding)
		if (checkedChapter) {
			chapters.push(checkedChapter)
		}
	}
	return { ...draft, chapters }
}

async function resumeChapterRewrite(
	progress: PodcastSegmentProgress | undefined,
	findingId: string,
	request: GeneratePodcastEpisodeSegmentOptions,
	writeDraft: WriteSegmentDraft,
): Promise<SegmentChapter | undefined> {
	// Reuse a prior answer, including an unusable reply.
	const saved = progress?.draft?.replacements.find(([id]) => id === findingId)
	if (saved) {
		return saved[1] ?? undefined
	}
	const replacement = await rewriteChapter(request, writeDraft)
	// Save the result before paying for another chapter.
	if (progress?.draft && (replacement || !request.rewriteSignal?.aborted)) {
		progress.draft.replacements.push([findingId, replacement ?? null])
		await progress.save(progress.draft)
	}
	return replacement
}

function chooseChapter(
	chapterDrafts: SegmentChapter[],
	replacementChapter: SegmentChapter | undefined,
	finding: PodcastEpisodeFinding,
): SegmentChapter | undefined {
	if (replacementChapter && !toChapterRejection(replacementChapter, finding)) {
		return replacementChapter
	}
	// preserve the final segment's dialogue if the rewrite also copied
	for (const chapter of chapterDrafts) {
		const remainingChapter = toRemainingChapter(chapter, finding)
		if (remainingChapter) {
			return remainingChapter
		}
	}
	return replacementChapter && toRemainingChapter(replacementChapter, finding)
}

async function rewriteChapter(
	request: GeneratePodcastEpisodeSegmentOptions,
	writeDraft: WriteSegmentDraft,
): Promise<SegmentChapter | undefined> {
	// stop starting paid calls when the activity needs to finish
	if (request.rewriteSignal?.aborted) {
		return undefined
	}
	try {
		const { chapters } = await writeDraft(request)
		// ignore a replacement for a different Finding
		const chapter = chapters[0]
		return chapters.length === 1 && chapter?.findingId === request.podcastEpisodeFindings[0]?.findingId
			? chapter
			: undefined
	} catch (error) {
		// keep permission and billing errors separate from a timeout
		const rewriteSignal = request.rewriteSignal
		const isTimeout =
			rewriteSignal?.aborted &&
			(error === rewriteSignal.reason || (error instanceof Error && error.name === "AbortError"))
		// fall back to checked sentences after a malformed or interrupted reply
		if (error instanceof RejectedScriptError || isTimeout) {
			return undefined
		}
		throw error
	}
}

/**
 * Builds the same script and optional replacement summary for the worker and eval.
 */
export function toCheckedPodcastEpisode(segments: PodcastEpisodeSegment[]): {
	podcastEpisodeScript: PodcastEpisodeScript
	shortenedSummary?: { title: string; description: string }
} {
	// keep the original title and description when all planned chapters survive
	const podcastEpisodeScript = toPodcastEpisodeScript(segments)
	const shortenedSummary = segments.some((segment) => segment.leftOutChapterCount)
		? toShortenedEpisodeSummary(podcastEpisodeScript)
		: undefined
	return { podcastEpisodeScript, shortenedSummary }
}

/**
 * Builds an episode summary from the chapters listeners will hear.
 */
export function toShortenedEpisodeSummary(script: PodcastEpisodeScript): { title: string; description: string } {
	const chapterTitles = script.segments.flatMap((segment) => segment.chapters.map((chapter) => chapter.title.trim()))
	const listedTitles = new Intl.ListFormat("en").format(chapterTitles)
	return {
		title: toClippedText(listedTitles, PODCAST_EPISODE_TITLE_MAX_CHARS),
		description: toClippedText(`Carl and Vienna talk about ${listedTitles}.`, PODCAST_EPISODE_DESCRIPTION_MAX_CHARS),
	}
}
