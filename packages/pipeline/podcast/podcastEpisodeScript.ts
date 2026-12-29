// a Podcast Episode's script. the segments' shape and limits, the checks on an earlier segment draft, the repairs of
// a last segment draft, and the script built from the checked segments

import {
	type PodcastEpisodeChapterScript,
	type PodcastEpisodeTurn,
	podcastEpisodeChapterScriptPayload,
	podcastEpisodeTurnPayload,
} from "@carlnotes/contracts/payloads"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { toTranscriptText } from "@carlnotes/contracts/podcastEpisodes"
import { z } from "zod"
import {
	checkSegmentDurations,
	toChapterRejection,
	toRemainingChapter,
	toWordCount,
} from "./podcastEpisodeChapterChecks"
import type { PodcastEpisodeOutline } from "./podcastEpisodeOutline"

// how many words the hosts speak in a minute
const WORDS_PER_MINUTE = 150

// the most minutes one speech call of an inspection chapter records
const MAX_SPEECH_CALL_MINUTES = 8

// the most characters that a chapter's title may have. a longer title is cut
export const MAX_CHAPTER_TITLE_CHARS = 80

// the turns that open every Podcast Episode's goodbye, after the last segment's sign-off
export const GOODBYE_OPENING_TURNS: PodcastEpisodeTurn[] = [
	{ speaker: "host", text: "Well, I've got more reading to do." },
	{ speaker: "cohost", text: "You always do." },
]

// one Finding as a script prompt lists it
export type PodcastEpisodeFinding = {
	findingId: string
	title: string
	sourceHost: string
	snippet: string
	relevanceExplanation: string
	content: string
}

// what one segment call writes. the transition into the segment and its chapters, each with its Finding's number.
// the first segment also has the cold open, and the last segment also has the closing turns about shared comments if
// any are placed there, the sign-off, and the goodbye
export const podcastEpisodeSegmentPayload = z.object({
	coldOpen: z.array(podcastEpisodeTurnPayload).optional(),
	transition: z.array(podcastEpisodeTurnPayload),
	chapters: z
		.array(
			podcastEpisodeChapterScriptPayload.pick({ title: true, turns: true }).extend({ findingNumber: z.number().int() }),
		)
		.min(1),
	closingSharedComments: z.array(podcastEpisodeTurnPayload).optional(),
	signOff: z.array(podcastEpisodeTurnPayload).optional(),
	goodbye: z.array(podcastEpisodeTurnPayload).optional(),
})
type PodcastEpisodeSegmentPayload = z.infer<typeof podcastEpisodeSegmentPayload>

// a Scan's chapter, which always narrates a Finding
type ScanChapterScript = Pick<PodcastEpisodeChapterScript, "title" | "turns"> & { findingId: string }

// the segment with each chapter's Finding number mapped back to the Finding's id
export type PodcastEpisodeSegment = Omit<PodcastEpisodeSegmentPayload, "chapters"> & {
	chapters: ScanChapterScript[]
	leftOutChapterCount?: number
}

// a script draft, or a whole script, that failed a check
export class RejectedScriptError extends Error {}

// what breaks a spoken line into words a username could be: anything outside a username's characters
const USERNAME_BREAK_PATTERN = /[^a-z0-9_-]+/

// what a segment draft must include for the shared comments placed in it: the usernames it credits, and whether it has
// closing turns
type SegmentSharedComments = { usernames: string[]; hasClosingSharedComments: boolean }

// a segment draft to check, the outline, the segment's index, its shared comments, and whether it is the call's last
// draft
export type ToCheckedPodcastEpisodeSegmentOptions = {
	podcastEpisodeFindings: PodcastEpisodeFinding[]
	segment: PodcastEpisodeSegment
	outline: PodcastEpisodeOutline
	segmentIndex: number
	segmentSharedComments?: SegmentSharedComments
	isLastScriptDraft?: boolean
}

// a segment with no shared comments placed in it
const NO_SEGMENT_SHARED_COMMENTS: SegmentSharedComments = { usernames: [], hasClosingSharedComments: false }

/**
 * Returns the checked segment, or the repaired last draft, and throws a RejectedScriptError if an earlier draft fails.
 */
export function toCheckedPodcastEpisodeSegment(options: ToCheckedPodcastEpisodeSegmentOptions): PodcastEpisodeSegment {
	return createPodcastEpisodeSegmentCheck()(options)
}

/**
 * Checks drafts and retains valid chapters for this segment’s final repair.
 */
export function createPodcastEpisodeSegmentCheck(): (
	options: ToCheckedPodcastEpisodeSegmentOptions,
) => PodcastEpisodeSegment {
	const previousChaptersByFindingId = new Map<string, ScanChapterScript>()
	return (options) => checkSegmentDraft(options, previousChaptersByFindingId)
}

function checkSegmentDraft(
	{
		podcastEpisodeFindings,
		segment,
		outline,
		segmentIndex,
		segmentSharedComments = NO_SEGMENT_SHARED_COMMENTS,
		isLastScriptDraft = false,
	}: ToCheckedPodcastEpisodeSegmentOptions,
	previousChaptersByFindingId: Map<string, ScanChapterScript>,
): PodcastEpisodeSegment {
	// tell the next draft about every copied chapter together
	const chapterRejections: string[] = []
	const findingsById = new Map(podcastEpisodeFindings.map((finding) => [finding.findingId, finding]))
	const chapters = segment.chapters.flatMap((chapter) => {
		// bound the title before including it in feedback for a retry
		const chapterWithClippedTitle = { ...chapter, title: toClippedText(chapter.title, MAX_CHAPTER_TITLE_CHARS) }
		const finding = findingsById.get(chapter.findingId)
		const chapterRejection = toChapterRejection(chapterWithClippedTitle, finding)
		// collect the failures without quoting source passages
		if (chapterRejection) {
			chapterRejections.push(chapterRejection)
			// keep a safe sentence from an earlier draft in case every later version copies
			if (finding && !previousChaptersByFindingId.has(chapter.findingId)) {
				const remainingChapter = toRemainingChapter(chapterWithClippedTitle, finding)
				if (remainingChapter) {
					previousChaptersByFindingId.set(chapter.findingId, remainingChapter)
				}
			}
			return []
		}
		// keep a usable draft only until this segment finishes
		if (finding && chapter.turns.length && !isLastScriptDraft) {
			previousChaptersByFindingId.set(chapter.findingId, chapterWithClippedTitle)
		}
		return [chapterWithClippedTitle]
	})
	// keep the other chapters on the final attempt
	if (chapterRejections.length && !isLastScriptDraft) {
		throw new RejectedScriptError(chapterRejections.join("\n"))
	}
	// Check dialogue outside the chapters as well, including the first thing listeners hear.
	const { segment: checkedSegmentDraft, rejection } = checkSegmentDurations(
		{ ...segment, chapters },
		podcastEpisodeFindings,
		isLastScriptDraft,
	)
	if (rejection) {
		throw new RejectedScriptError(rejection)
	}
	const outlinedFindingIds = outline.segments[segmentIndex]?.chapters.map((chapter) => chapter.findingId) ?? []

	// repair the last draft, and reject an earlier draft that fails a check
	if (isLastScriptDraft) {
		// recover a Finding missing altogether from the final draft
		const recoveredChapters = outlinedFindingIds.flatMap((findingId) => {
			const currentChapter = chapters.find((chapter) => chapter.findingId === findingId)
			if (currentChapter) {
				return [currentChapter]
			}
			// check the earlier text against the material still available
			const previousChapter = previousChaptersByFindingId.get(findingId)
			const finding = findingsById.get(findingId)
			return previousChapter && finding && !toChapterRejection(previousChapter, finding) ? [previousChapter] : []
		})
		return toRepairedPodcastEpisodeSegment(
			{ ...checkedSegmentDraft, chapters: recoveredChapters },
			segmentSharedComments,
		)
	}
	checkPodcastEpisodeSegment({
		segment: checkedSegmentDraft,
		outlinedFindingIds,
		isFirstSegment: segmentIndex === 0,
		isLastSegment: segmentIndex === outline.segments.length - 1,
	})
	checkSegmentSharedComments(checkedSegmentDraft, segmentSharedComments)
	return checkedSegmentDraft
}

/**
 * Builds the script from the segments that have a chapter, ending on the last segment's sign-off and goodbye.
 * Throws a RejectedScriptError if no segment has a chapter.
 */
export function toPodcastEpisodeScript(segments: PodcastEpisodeSegment[]): PodcastEpisodeScript {
	// leave out each segment with no chapter, and reject a script with no chapter
	const narratedSegments = segments.filter((segment) => segment.chapters.length > 0)
	if (narratedSegments.length === 0) {
		throw new RejectedScriptError("the script has no chapter")
	}

	// return the first segment's cold open, the narrated segments, and the last segment's sign-off
	const lastSegment = segments.at(-1)
	return {
		coldOpen: segments[0]?.coldOpen ?? [],
		segments: narratedSegments.map(({ transition, chapters }) => ({ transition, chapters })),
		signOff: toSignOffTurns(lastSegment ?? {}),
	}
}

/**
 * Returns the turns a script stores as its sign-off: the closing turns about shared comments, the sign-off, the
 * goodbye's opening turns, and the goodbye.
 */
export function toSignOffTurns({
	closingSharedComments = [],
	signOff = [],
	goodbye = [],
}: Pick<PodcastEpisodeSegment, "closingSharedComments" | "signOff" | "goodbye">): PodcastEpisodeTurn[] {
	return [...closingSharedComments, ...signOff, ...GOODBYE_OPENING_TURNS, ...goodbye]
}

/**
 * Returns a goodbye opening turn's text without its end punctuation.
 */
export function toGoodbyeOpeningLine(goodbyeOpeningTurn: PodcastEpisodeTurn): string {
	return goodbyeOpeningTurn.text.replace(/[.!?]+$/, "")
}

/**
 * Checks whether a turn repeats a goodbye opening turn, ignoring case, end punctuation, and a leading "well".
 */
export function isRepeatedGoodbyeOpeningTurn(turn: PodcastEpisodeTurn): boolean {
	const turnText = toComparableTurnText(turn)
	return GOODBYE_OPENING_TURNS.some((goodbyeOpeningTurn) => turnText.includes(toComparableTurnText(goodbyeOpeningTurn)))
}

// a turn's text in lower case, without its end punctuation and a leading "well"
function toComparableTurnText(turn: PodcastEpisodeTurn): string {
	return toGoodbyeOpeningLine(turn)
		.toLowerCase()
		.replace(/^well,?\s+/, "")
}

/**
 * Returns how long a script runs in minutes, estimated from its word count.
 */
export function toScriptMinutes(podcastEpisodeScript: PodcastEpisodeScript): number {
	const segmentTurns = podcastEpisodeScript.segments.flatMap((segment) => [
		...segment.transition,
		...segment.chapters.flatMap((chapter) => chapter.turns),
	])
	return toTurnMinutes([...podcastEpisodeScript.coldOpen, ...segmentTurns, ...podcastEpisodeScript.signOff])
}

/**
 * Returns each chapter's turns as they are recorded, with the cold open, each transition, and the sign-off in their chapters.
 */
export function toChapterTurns(podcastEpisodeScript: PodcastEpisodeScript): PodcastEpisodeTurn[][] {
	// join each segment's transition to its first chapter
	const chapterTurns = podcastEpisodeScript.segments.flatMap((segment) =>
		segment.chapters.map((chapter, i) => [...(i === 0 ? segment.transition : []), ...chapter.turns]),
	)

	// add the cold open to the first chapter and the sign-off to the last chapter
	const lastPosition = chapterTurns.length - 1
	return chapterTurns.map((turns, position) => [
		...(position === 0 ? podcastEpisodeScript.coldOpen : []),
		...turns,
		...(position === lastPosition ? podcastEpisodeScript.signOff : []),
	])
}

// one speech clip of a chapter: the part it records, and its turns
export type ChapterClip = { partIndex: number; turns: PodcastEpisodeTurn[] }

/**
 * Returns a chapter's speech clips in order. A Scan's chapter is one clip of the turns it records. An inspection
 * chapter has a clip for each part, with the turns recorded before and after its own in its first and last parts, and
 * a part past 8 minutes is split into more clips.
 */
export function toChapterClips(podcastEpisodeScript: PodcastEpisodeScript, position: number): ChapterClip[] {
	// a Scan's chapter is one clip
	const scriptChapter = podcastEpisodeScript.segments.flatMap((segment) => segment.chapters)[position]
	const chapterTurns = toChapterTurns(podcastEpisodeScript)[position]
	if (!scriptChapter || !chapterTurns) {
		return []
	}
	if (!scriptChapter.parts?.length) {
		return [{ partIndex: 0, turns: chapterTurns }]
	}

	// the turns recorded before the chapter's own, such as the cold open, and after them, which the last chapter's
	// sign-off is
	const isLastChapter = position === toChapterTurns(podcastEpisodeScript).length - 1
	const trailingTurnCount = isLastChapter ? podcastEpisodeScript.signOff.length : 0
	const leadingTurnCount = chapterTurns.length - scriptChapter.turns.length - trailingTurnCount
	const leadingTurns = chapterTurns.slice(0, leadingTurnCount)
	const trailingTurns = chapterTurns.slice(chapterTurns.length - trailingTurnCount)

	// each part's turns in order, the last part taking any turn the counts leave over
	let partStart = 0
	const lastPartIndex = scriptChapter.parts.length - 1
	const partTurns = scriptChapter.parts.map((part, partIndex) => {
		const partEnd = partIndex === lastPartIndex ? scriptChapter.turns.length : partStart + part.turnCount
		const turns = scriptChapter.turns.slice(partStart, partEnd)
		partStart = partEnd
		return [...(partIndex === 0 ? leadingTurns : []), ...turns, ...(partIndex === lastPartIndex ? trailingTurns : [])]
	})

	// split each part into clips under the speech call's limit
	return partTurns.flatMap((turns, partIndex) =>
		toSpeechCallTurns(turns).map((clipTurns) => ({ partIndex, turns: clipTurns })),
	)
}

// the turns in groups of at most 8 minutes each, in order. a turn longer than that is a group of its own
function toSpeechCallTurns(turns: PodcastEpisodeTurn[]): PodcastEpisodeTurn[][] {
	// add each turn to the last group, or to a new one
	const speechCallTurns: PodcastEpisodeTurn[][] = []
	for (const turn of turns) {
		// the turn joins the last group if it keeps that group under the limit
		const lastTurns = speechCallTurns.at(-1)
		if (lastTurns && toTurnMinutes([...lastTurns, turn]) <= MAX_SPEECH_CALL_MINUTES) {
			lastTurns.push(turn)
			continue
		}

		// otherwise it starts a new group
		speechCallTurns.push([turn])
	}
	return speechCallTurns
}

// a segment draft to check, the Findings that the outline gave it, and whether it opens or closes the Podcast Episode
type CheckPodcastEpisodeSegmentOptions = {
	segment: PodcastEpisodeSegment
	outlinedFindingIds: string[]
	isFirstSegment: boolean
	isLastSegment: boolean
}

// throw a RejectedScriptError if the chapters do not match the outlined Findings one for one,
// the first segment has no cold open, or the last has no sign-off, no goodbye, or a repeated goodbye opening turn
function checkPodcastEpisodeSegment({
	segment,
	outlinedFindingIds,
	isFirstSegment,
	isLastSegment,
}: CheckPodcastEpisodeSegmentOptions): void {
	// reject a chapter for a Finding that the outline did not give the segment
	const writtenFindingIds = segment.chapters.map((chapter) => chapter.findingId)
	const unknownFindingId = writtenFindingIds.find((writtenFindingId) => !outlinedFindingIds.includes(writtenFindingId))
	if (unknownFindingId) {
		throw new RejectedScriptError(`a chapter cites a finding that was not in its input: ${unknownFindingId}`)
	}

	// reject a segment without exactly one chapter for each outlined Finding
	const isEveryFindingWrittenOnce =
		writtenFindingIds.length === outlinedFindingIds.length &&
		new Set(writtenFindingIds).size === writtenFindingIds.length
	if (!isEveryFindingWrittenOnce) {
		throw new RejectedScriptError("the segment does not have one chapter for each of its findings")
	}

	// reject a first segment with no cold open
	if (isFirstSegment && !segment.coldOpen?.length) {
		throw new RejectedScriptError("the first segment has no cold open")
	}

	// reject a last segment with no sign-off or no goodbye
	if (isLastSegment && !segment.signOff?.length) {
		throw new RejectedScriptError("the last segment has no sign-off")
	}
	if (isLastSegment && !segment.goodbye?.length) {
		throw new RejectedScriptError("the last segment has no goodbye")
	}

	// reject a sign-off or a goodbye that repeats a goodbye opening turn
	const repeatedOpeningTurn = [...(segment.signOff ?? []), ...(segment.goodbye ?? [])].find(
		isRepeatedGoodbyeOpeningTurn,
	)
	if (repeatedOpeningTurn) {
		throw new RejectedScriptError(
			`the sign-off or the goodbye repeats "${repeatedOpeningTurn.text}", which the show adds itself`,
		)
	}
}

// throw a RejectedScriptError if closing turns run with no shared comment to close on, or are missing with one, or if
// a shared comment's author goes uncredited
function checkSegmentSharedComments(
	segment: PodcastEpisodeSegment,
	{ usernames, hasClosingSharedComments }: SegmentSharedComments,
): void {
	const closingTurns = segment.closingSharedComments ?? []
	if (hasClosingSharedComments && closingTurns.length === 0) {
		throw new RejectedScriptError("the segment has hot takes to close on and no closingSharedComments")
	}
	if (!hasClosingSharedComments && closingTurns.length > 0) {
		throw new RejectedScriptError("the segment has closingSharedComments and no hot takes to close on")
	}

	// each author is named in a chapter or in the closing turns
	const spokenTurns = [...segment.chapters.flatMap((chapter) => chapter.turns), ...closingTurns]
	const spokenText = spokenTurns.map((turn) => turn.text).join("\n")
	const uncreditedUsername = usernames.find((username) => !isUsernameSpoken(spokenText, username))
	if (uncreditedUsername) {
		throw new RejectedScriptError(`the segment does not credit the hot take by ${uncreditedUsername}`)
	}

	// Vienna asks about each closing Comment, so the first closing turn that names its author is Vienna's
	const unaskedUsername = usernames.find((username) => {
		const firstTurn = closingTurns.find((turn) => isUsernameSpoken(turn.text, username))
		return firstTurn?.speaker === "host"
	})
	if (unaskedUsername) {
		throw new RejectedScriptError(`Carl raises the closing hot take by ${unaskedUsername}, and Vienna asks about it`)
	}
}

/**
 * Checks whether spoken text names a username as a whole word, in any case.
 */
export function isUsernameSpoken(spokenText: string, username: string): boolean {
	return spokenText.toLowerCase().split(USERNAME_BREAK_PATTERN).includes(username.toLowerCase())
}

// remove repeated goodbye openings and unsupported closing turns
function toRepairedPodcastEpisodeSegment(
	segment: PodcastEpisodeSegment,
	{ hasClosingSharedComments }: SegmentSharedComments,
): PodcastEpisodeSegment {
	const signOff = segment.signOff?.filter((turn) => !isRepeatedGoodbyeOpeningTurn(turn))
	const goodbye = segment.goodbye?.filter((turn) => !isRepeatedGoodbyeOpeningTurn(turn))
	const closingSharedComments = hasClosingSharedComments ? segment.closingSharedComments : undefined
	return { ...segment, closingSharedComments, signOff, goodbye }
}

/**
 * Returns a text within the character limit. A longer text is cut at its last word boundary and ends in an ellipsis.
 */
export function toClippedText(text: string, maxChars: number): string {
	// return a trimmed text that fits the limit
	const trimmedText = text.trim()
	if (trimmedText.length <= maxChars) {
		return trimmedText
	}

	// cut before the word that would run past the limit, leaving room for the ellipsis
	const clippedText = trimmedText.slice(0, maxChars - 1)
	const lastSpaceIndex = clippedText.lastIndexOf(" ")
	const wholeWordText = lastSpaceIndex > 0 ? clippedText.slice(0, lastSpaceIndex) : clippedText
	return `${wholeWordText.replace(/[\s.,;:!?–—-]+$/, "")}…`
}

// how long the turns run in minutes at the hosts' speaking rate. an inline tag such as <laugh> is not a word
function toTurnMinutes(turns: PodcastEpisodeTurn[]): number {
	const spokenText = turns.map((turn) => toTranscriptText(turn.text)).join(" ")
	return toWordCount(spokenText) / WORDS_PER_MINUTE
}
