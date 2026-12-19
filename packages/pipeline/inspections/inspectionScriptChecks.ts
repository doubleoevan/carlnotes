// the checks on an inspection podcast episode's script drafts, with no model. the outline's limits, for each chapter
// its parts, the never-read-aloud and component checks on every turn, and the highlight check, and the script check
// that the chapters are the planned ones in order. an earlier draft that fails is rejected with the reason, and the
// last draft is repaired: a failing turn is removed, and a chapter with a part left with no turn fails the script, so
// no planned finding loses its chapter
import {
	type PodcastEpisodeChapterScript,
	type PodcastEpisodeTurn,
	podcastEpisodeTurnPayload,
} from "@carlnotes/contracts/payloads"
import { PODCAST_EPISODE_DESCRIPTION_MAX_CHARS, PODCAST_EPISODE_TITLE_MAX_CHARS } from "@carlnotes/contracts/podcast"
import {
	isRepeatedGoodbyeOpeningTurn,
	MAX_CHAPTER_TITLE_CHARS,
	RejectedScriptError,
	toClippedText,
} from "../podcast/podcastEpisodeScript"
import type { InspectionFindingHighlight } from "../topicVideo/inspectionVisuals"
import { toRefusedSpokenToken } from "./inspectionSpokenTokens"

export { toRefusedSpokenToken } from "./inspectionSpokenTokens"

import type {
	InspectionChapterDraft,
	InspectionPodcastEpisodeOutline,
	InspectionTurn,
} from "./inspectionPodcastEpisodeScript"
import type { PlannedInspectionChapter } from "./planInspectionPodcastEpisode"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

// how many parts a finding chapter has: where it sits, the problem, and the fix
const FINDING_CHAPTER_PART_COUNT = 3

// the most characters of a turn that a rejection quotes
const QUOTED_TURN_CHARS = 80

// a chapter as it is stored: its first chapter's cold open, its parts' turns, a finding chapter's highlight, and the
// last chapter's sign-off and goodbye
export type CheckedInspectionChapter = {
	coldOpen: PodcastEpisodeTurn[]
	partTurns: PodcastEpisodeTurn[][]
	highlight: InspectionFindingHighlight | null
	signOff: PodcastEpisodeTurn[]
	goodbye: PodcastEpisodeTurn[]
}

// a chapter draft to check, its planned chapter, the architecture read, where it sits, and whether it is the call's
// last draft
export type ToCheckedInspectionChapterOptions = {
	chapterDraft: InspectionChapterDraft
	plannedChapter: PlannedInspectionChapter
	architecture: InspectionArchitecture
	// whether the chapter opens or closes the podcast episode, and whether this is the call's last draft
	isFirstChapter: boolean
	isLastChapter: boolean
	isLastScriptDraft: boolean
}

// an outline draft to check, the planned chapters it titles, and whether it is the call's last draft
export type ToCheckedInspectionOutlineOptions = {
	outline: InspectionPodcastEpisodeOutline
	plannedChapters: PlannedInspectionChapter[]
	findingTitles?: Map<string, string>
	isLastScriptDraft: boolean
}

// the names of an architecture read's components and edges in lowercase, which a turn and a highlight are checked
// against
type ArchitectureNames = { componentNames: Set<string>; edgeKeys: Set<string> }

/**
 * Returns the checked outline, or the repaired last draft, and throws a RejectedScriptError if an earlier draft fails.
 */
export function toCheckedInspectionOutline({
	outline,
	plannedChapters,
	findingTitles,
	isLastScriptDraft,
}: ToCheckedInspectionOutlineOptions): InspectionPodcastEpisodeOutline {
	// reject an earlier draft past a limit, with another number of chapter titles, or with a title no host may say
	const failureReason = toOutlineFailureReason(outline, plannedChapters.length)
	if (failureReason && !isLastScriptDraft) {
		throw new RejectedScriptError(failureReason)
	}

	// Repair a missing or refused chapter title from the original finding.
	const chapterTitles = plannedChapters.map((plannedChapter, i) => {
		const chapterTitle = toClippedText(outline.chapterTitles[i] ?? "", MAX_CHAPTER_TITLE_CHARS)
		return chapterTitle && !isTemplateTitle(chapterTitle) && toRefusedSpokenToken(chapterTitle) === null
			? chapterTitle
			: toFallbackChapterTitle(plannedChapter, findingTitles)
	})
	// Repair a numbered or generic episode title with the lead chapter.
	return {
		title: toClippedText(
			isTemplateTitle(outline.title) ? (chapterTitles[0] ?? "What the review uncovered") : outline.title,
			PODCAST_EPISODE_TITLE_MAX_CHARS,
		),
		description: toClippedText(outline.description, PODCAST_EPISODE_DESCRIPTION_MAX_CHARS),
		chapterTitles,
	}
}

/**
 * Returns the checked chapter, or the repaired last draft. Throws a RejectedScriptError if an earlier draft fails, or
 * if the last draft leaves a part of the chapter with no turn, because a planned chapter is never dropped.
 */
export function toCheckedInspectionChapter(
	toCheckedInspectionChapterOptions: ToCheckedInspectionChapterOptions,
): CheckedInspectionChapter {
	// reject an earlier draft with any failure
	const failureReason = toChapterFailureReason(toCheckedInspectionChapterOptions)
	if (failureReason && !toCheckedInspectionChapterOptions.isLastScriptDraft) {
		throw new RejectedScriptError(failureReason)
	}
	return toRepairedInspectionChapter(toCheckedInspectionChapterOptions)
}

/**
 * Returns why a turn fails the never-read-aloud check or the component check, or null if it passes. Every component a
 * turn names is in the architecture read.
 */
export function toTurnFailureReason(turn: InspectionTurn, architectureNames: ArchitectureNames): string | null {
	// a token no host may say
	const quotedTurn = `the turn "${toClippedText(turn.text, QUOTED_TURN_CHARS)}"`
	const refusedToken = toRefusedSpokenToken(turn.text)
	if (refusedToken !== null) {
		return `${quotedTurn} says "${refusedToken}", which is never read aloud`
	}

	// a component the architecture read does not list
	const unknownComponentName = turn.componentNames.find(
		(componentName) => !architectureNames.componentNames.has(toNameKey(componentName)),
	)
	return unknownComponentName === undefined
		? null
		: `${quotedTurn} names the component "${unknownComponentName}", which the architecture does not list`
}

/**
 * Returns why a script's chapters are not the plan's chapters in order, each finding chapter with its planned
 * Inspection Finding, or null if they are. A script that fails it is never saved, so no planned finding is left
 * without its chapter.
 */
export function toChapterMappingFailureReason(
	plannedChapters: PlannedInspectionChapter[],
	scriptChapters: Pick<PodcastEpisodeChapterScript, "chapterKind" | "inspectionFindingId">[],
): string | null {
	// one chapter for each planned chapter
	if (scriptChapters.length !== plannedChapters.length) {
		return `the script has ${scriptChapters.length} chapters for ${plannedChapters.length} planned chapters`
	}

	// each chapter of its planned kind, and a finding chapter with its planned finding
	for (const [i, plannedChapter] of plannedChapters.entries()) {
		const plannedFindingId = plannedChapter.chapterKind === "finding" ? plannedChapter.inspectionFindingId : undefined
		const scriptChapter = scriptChapters[i]

		// a chapter that is its planned one passes
		if (
			scriptChapter?.chapterKind === plannedChapter.chapterKind &&
			scriptChapter.inspectionFindingId === plannedFindingId
		) {
			continue
		}

		// the first chapter that is not its planned one
		const plannedFindingText = plannedFindingId ? ` of Inspection Finding ${plannedFindingId}` : ""
		return `chapter ${i + 1} is not the planned ${plannedChapter.chapterKind} chapter${plannedFindingText}`
	}
	return null
}

/**
 * Returns an architecture read's component names and edges in lowercase, for the checks to read.
 */
export function toArchitectureNames(architecture: InspectionArchitecture): ArchitectureNames {
	return {
		componentNames: new Set(architecture.components.map((component) => toNameKey(component.name))),
		edgeKeys: new Set(architecture.edges.map(toEdgeKey)),
	}
}

// why an outline draft fails, or null if it passes
function toOutlineFailureReason(outline: InspectionPodcastEpisodeOutline, chapterCount: number): string | null {
	// a title or a description past its limit
	if (outline.title.length > PODCAST_EPISODE_TITLE_MAX_CHARS) {
		return `the title has ${outline.title.length} characters, over the ${PODCAST_EPISODE_TITLE_MAX_CHARS} allowed`
	}
	if (outline.description.length > PODCAST_EPISODE_DESCRIPTION_MAX_CHARS) {
		const descriptionLimitText = `over the ${PODCAST_EPISODE_DESCRIPTION_MAX_CHARS} allowed`
		return `the description has ${outline.description.length} characters, ${descriptionLimitText}`
	}

	// a chapter title for each planned chapter, each one a host may say
	if (outline.chapterTitles.length !== chapterCount) {
		return `the outline has ${outline.chapterTitles.length} chapter titles for ${chapterCount} chapters`
	}
	const refusedChapterTitle = outline.chapterTitles.find((chapterTitle) => toRefusedSpokenToken(chapterTitle) !== null)
	return refusedChapterTitle === undefined
		? null
		: `the chapter title "${refusedChapterTitle}" holds a file path, an identifier, or code`
}

function isTemplateTitle(title: string): boolean {
	return (
		!title.trim() ||
		/^(?:issue\s*#?\s*\d+|(?:code quality|quality|security|tech stack|performance|upgrades|health code) inspection)[.!]?$/i.test(
			title.trim(),
		)
	)
}

// Prefer a saved title even if the model numbered or omitted the chapter.
function toFallbackChapterTitle(chapter: PlannedInspectionChapter, titles?: Map<string, string>): string {
	if (chapter.chapterKind === "architecture") {
		return "How it is built"
	}
	return findingChapterTitle(titles?.get(chapter.inspectionFindingId))
}

/** Use a short description when a finding has not yet received a title. */
export function findingChapterTitle(title?: string | null, mechanism?: string): string {
	for (const candidate of [title, mechanism]) {
		// Reject template wording and code even in the stored finding.
		const text = toClippedText(candidate ?? "", MAX_CHAPTER_TITLE_CHARS)
		if (!isTemplateTitle(text) && toRefusedSpokenToken(text) === null) {
			return text
		}
	}
	// Keep the chapter descriptive when neither candidate is safe to read.
	return "What needs attention"
}

// why a chapter draft fails, or null if it passes: its parts, its cold open, sign-off, and goodbye, each turn, and a
// finding chapter's highlight
function toChapterFailureReason({
	chapterDraft,
	plannedChapter,
	architecture,
	isFirstChapter,
	isLastChapter,
}: ToCheckedInspectionChapterOptions): string | null {
	// the parts: three for a finding chapter and one for the architecture chapter, none of them empty
	const partCount = plannedChapter.chapterKind === "finding" ? FINDING_CHAPTER_PART_COUNT : 1
	if (chapterDraft.parts.length !== partCount || chapterDraft.parts.some((part) => part.turns.length === 0)) {
		return `the ${plannedChapter.chapterKind} chapter has ${chapterDraft.parts.length} parts, and it needs ${partCount} with turns in each`
	}

	// the cold open, sign-off, and goodbye where they belong
	const bookendFailureReason = toBookendFailureReason(chapterDraft, isFirstChapter, isLastChapter)
	if (bookendFailureReason) {
		return bookendFailureReason
	}

	// the first failing turn of the parts, then of the cold open, sign-off, and goodbye
	const architectureNames = toArchitectureNames(architecture)
	const partTurnFailureReasons = chapterDraft.parts
		.flatMap((part) => part.turns)
		.map((turn) => toTurnFailureReason(turn, architectureNames))
	const bookendTurnFailureReasons = toBookendTurns(chapterDraft).map((turn) =>
		toTurnFailureReason({ ...turn, componentNames: [] }, architectureNames),
	)
	const turnFailureReason = [...partTurnFailureReasons, ...bookendTurnFailureReasons].find(Boolean)
	if (turnFailureReason) {
		return turnFailureReason
	}

	// a finding chapter's highlight
	return plannedChapter.chapterKind === "finding"
		? toHighlightFailureReason(chapterDraft.highlight, architectureNames)
		: null
}

// why the cold open, sign-off, or goodbye is missing or repeats a goodbye opening turn, or null if they pass
function toBookendFailureReason(
	chapterDraft: InspectionChapterDraft,
	isFirstChapter: boolean,
	isLastChapter: boolean,
): string | null {
	// the first chapter opens with the cold open, and the last closes with the sign-off and the goodbye
	if (isFirstChapter && !chapterDraft.coldOpen?.length) {
		return "the first chapter has no cold open"
	}
	if (isLastChapter && (!chapterDraft.signOff?.length || !chapterDraft.goodbye?.length)) {
		return "the last chapter needs a sign-off and a goodbye"
	}

	// the show adds the goodbye's opening turns itself
	const repeatedOpeningTurn = [...(chapterDraft.signOff ?? []), ...(chapterDraft.goodbye ?? [])].find(
		isRepeatedGoodbyeOpeningTurn,
	)
	return repeatedOpeningTurn
		? `the sign-off or the goodbye repeats "${repeatedOpeningTurn.text}", which the show adds itself`
		: null
}

// why a finding chapter's highlight fails, or null if each component and edge it names is in the architecture read
function toHighlightFailureReason(
	highlight: InspectionChapterDraft["highlight"],
	architectureNames: ArchitectureNames,
): string | null {
	// a finding chapter names its highlight
	if (!highlight) {
		return "the finding chapter has no highlight"
	}

	// each component and edge is in the architecture read
	const unknownComponentName = highlight.componentNames.find(
		(componentName) => !architectureNames.componentNames.has(toNameKey(componentName)),
	)
	if (unknownComponentName !== undefined) {
		return `the highlight names the component "${unknownComponentName}", which the architecture does not list`
	}

	// each edge is one the architecture read holds
	const unknownEdge = highlight.edges.find((edge) => !architectureNames.edgeKeys.has(toEdgeKey(edge)))
	return unknownEdge
		? `the highlight names the edge from "${unknownEdge.from}" to "${unknownEdge.to}", which the architecture does not hold`
		: null
}

// repair the last chapter draft. remove each failing turn, the highlight's unknown names, and a cold open, sign-off, or
// goodbye that does not belong. a planned chapter is never dropped, so one whose parts are not all there with a turn in
// each fails the script
function toRepairedInspectionChapter({
	chapterDraft,
	plannedChapter,
	architecture,
	isFirstChapter,
	isLastChapter,
}: ToCheckedInspectionChapterOptions): CheckedInspectionChapter {
	// each part's passing turns, as the stored script keeps them
	const architectureNames = toArchitectureNames(architecture)
	const passingPartTurns = chapterDraft.parts.map((part) =>
		part.turns.filter((turn) => toTurnFailureReason(turn, architectureNames) === null).map(toPodcastEpisodeTurn),
	)

	// a finding chapter's three parts, and the architecture chapter's one, each with a turn left
	const isFindingChapter = plannedChapter.chapterKind === "finding"
	const partTurns = isFindingChapter ? passingPartTurns : [passingPartTurns.flat()]
	const partCount = isFindingChapter ? FINDING_CHAPTER_PART_COUNT : 1
	if (partTurns.length !== partCount || partTurns.some((turns) => turns.length === 0)) {
		throw new RejectedScriptError(
			`the ${plannedChapter.chapterKind} chapter has a part with no turn left after its checks`,
		)
	}

	// the bookends' passing turns where they belong, and a finding chapter's highlight with its known names alone
	const toPassingBookendTurns = (turns: PodcastEpisodeTurn[] | undefined): PodcastEpisodeTurn[] =>
		(turns ?? []).filter((turn) => toRefusedSpokenToken(turn.text) === null && !isRepeatedGoodbyeOpeningTurn(turn))
	return {
		coldOpen: isFirstChapter ? toPassingBookendTurns(chapterDraft.coldOpen) : [],
		partTurns,
		highlight: isFindingChapter ? toKnownHighlight(chapterDraft.highlight, architectureNames) : null,
		signOff: isLastChapter ? toPassingBookendTurns(chapterDraft.signOff) : [],
		goodbye: isLastChapter ? toPassingBookendTurns(chapterDraft.goodbye) : [],
	}
}

// a highlight with only the components and edges the architecture read holds, or none that moves
function toKnownHighlight(
	highlight: InspectionChapterDraft["highlight"],
	architectureNames: ArchitectureNames,
): InspectionFindingHighlight {
	// no highlight lights nothing
	if (!highlight) {
		return { nodeNames: [], edges: [], motion: "none" }
	}

	// the known components and edges, and the motion
	const nodeNames = highlight.componentNames.filter((componentName) =>
		architectureNames.componentNames.has(toNameKey(componentName)),
	)
	const edges = highlight.edges.filter((edge) => architectureNames.edgeKeys.has(toEdgeKey(edge)))
	return { nodeNames, edges, motion: highlight.motion }
}

// the cold open, sign-off, and goodbye turns of a draft
function toBookendTurns(chapterDraft: InspectionChapterDraft): PodcastEpisodeTurn[] {
	return [...(chapterDraft.coldOpen ?? []), ...(chapterDraft.signOff ?? []), ...(chapterDraft.goodbye ?? [])]
}

// a turn as the stored script keeps it, without the file, symbol, and components it cited
function toPodcastEpisodeTurn(turn: InspectionTurn): PodcastEpisodeTurn {
	return podcastEpisodeTurnPayload.parse(turn)
}

// a name as the checks compare it: trimmed and in lowercase
function toNameKey(name: string): string {
	return name.trim().toLowerCase()
}

// an edge as the checks compare it: both ends' names
function toEdgeKey(edge: { from: string; to: string }): string {
	return `${toNameKey(edge.from)}\u0000${toNameKey(edge.to)}`
}
