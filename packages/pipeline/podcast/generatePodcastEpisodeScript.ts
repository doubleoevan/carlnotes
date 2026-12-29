// the model calls that write a Podcast Episode's script drafts, the prompts that they send,
// and the retry that writes drafts until one passes its checks. a call returns its draft unchecked, with its cost

import { PODCAST_EPISODE_SPEAKER_NAMES } from "@carlnotes/contracts/podcastEpisodes"
import { toSharedCommentLine } from "@carlnotes/contracts/socialText"
import type { PodcastSharedComment } from "@carlnotes/db/sharedComments"
import { premiumModelCost } from "@carlnotes/models/budget"
import { LOW_REASONING_PROVIDER_OPTIONS, scoreModel } from "@carlnotes/models/models"
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { toTopicMemoryPromptTemplate } from "@carlnotes/models/prompts/topicMemoryBackground"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, NoObjectGeneratedError, Output } from "ai"
import { mentionsCarlNotesFeature } from "./podcastEpisodeDocs"
import { toRecordingHostsBlock } from "./podcastEpisodeHosts"
import { type PodcastEpisodeOutline, podcastEpisodeOutlinePayload } from "./podcastEpisodeOutline"
import { loadPodcastEpisodeOutlineBlocks, loadPodcastEpisodeSegmentBlocks } from "./podcastEpisodePromptBlocks"
import {
	GOODBYE_OPENING_TURNS,
	type PodcastEpisodeFinding,
	type PodcastEpisodeSegment,
	podcastEpisodeSegmentPayload,
	RejectedScriptError,
	toGoodbyeOpeningLine,
} from "./podcastEpisodeScript"
import { toSharedCommentPlacements } from "./podcastEpisodeSharedComments"

// how many words a segment's prompt asks for per planned minute, below the hosts' speaking rate.
// a model writes past a word count more often than short of it
export const PLANNED_WORDS_PER_MINUTE = 125

// how many words of a Resource's stored content reach a prompt
export const MAX_RESOURCE_WORDS = 1500

// the most drafts that one script call writes
const SCRIPT_DRAFT_ATTEMPTS = 3

// what a first draft's prompt says in place of a rejection
const NO_REJECTION_REASON = "none"

// what a segment's prompt lists if it has no shared comment to talk about
const NO_SHARED_COMMENTS = "none"

// what one draft is told. why the previous draft was rejected, and whether it is the call's last draft
export type ScriptDraftAttempt = { rejectionReason?: string; isLastScriptDraft: boolean }

// a model call's script draft with what the call cost in dollars
export type ScriptCallResult<ScriptDraft> = { scriptDraft: ScriptDraft; costDollars: number }

// one outline call. the Topic's name and prompt, the Findings to plan, the most minutes to plan,
// and the litellm key to bill
export type GeneratePodcastEpisodeOutlineOptions = {
	docsBlock?: string
	topicName: string
	topicPrompt: string
	topicMemoryPrompt?: string
	podcastEpisodeFindings: PodcastEpisodeFinding[]
	// the comments the topic's editors shared with the podcast that this Podcast Episode takes
	sharedComments?: PodcastSharedComment[]
	maxMinutes: number
	litellmApiKey?: string
	// why the previous draft was rejected
	rejectionReason?: string
}

// one segment call. what an outline call takes, the outline, and the index of the segment to write
export type GeneratePodcastEpisodeSegmentOptions = GeneratePodcastEpisodeOutlineOptions & {
	outline: PodcastEpisodeOutline
	segmentIndex: number
	isChapterRewrite?: boolean
	rewriteSignal?: AbortSignal
	copiedPassage?: string
}

/**
 * Writes one draft of the Podcast Episode's outline and returns the draft with what the model call cost.
 */
export async function generatePodcastEpisodeOutline(
	generatePodcastEpisodeOutlineOptions: GeneratePodcastEpisodeOutlineOptions,
): Promise<ScriptCallResult<PodcastEpisodeOutline>> {
	// write the prompt and ask the model for an outline of the schema's shape
	const outlinePrompt = await buildOutlinePrompt(generatePodcastEpisodeOutlineOptions)
	const { output: outlineDraft, usage } = await generateText({
		model: scoreModel(generatePodcastEpisodeOutlineOptions.litellmApiKey),
		output: Output.object({ schema: podcastEpisodeOutlinePayload }),
		prompt: outlinePrompt.prompt,
		providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
		...promptTelemetry(outlinePrompt),
	}).catch(throwScriptDraftError)

	// map each chapter's Finding number back to its id, and price the call
	const { podcastEpisodeFindings } = generatePodcastEpisodeOutlineOptions
	const segments = outlineDraft.segments.map((segment) => ({
		...segment,
		chapters: segment.chapters.map(({ findingNumber, ...chapter }) => ({
			...chapter,
			findingId: toListedFindingId(findingNumber, podcastEpisodeFindings),
		})),
	}))
	const costDollars = premiumModelCost(usage)
	return { scriptDraft: { ...outlineDraft, segments }, costDollars }
}

/**
 * Writes one draft of a segment's turns against the outline and returns the draft with what the model call cost.
 */
export async function generatePodcastEpisodeSegment(
	generatePodcastEpisodeSegmentOptions: GeneratePodcastEpisodeSegmentOptions,
	onRejectedDraftCost?: (costDollars: number) => Promise<void> | void,
): Promise<ScriptCallResult<PodcastEpisodeSegment>> {
	// write the prompt and ask the model for a segment of the schema's shape
	const segmentPrompt = await buildSegmentPrompt(generatePodcastEpisodeSegmentOptions)
	const segmentSchema = generatePodcastEpisodeSegmentOptions.isChapterRewrite
		? podcastEpisodeSegmentPayload
				.pick({ chapters: true })
				.extend({ chapters: podcastEpisodeSegmentPayload.shape.chapters.length(1) })
		: podcastEpisodeSegmentPayload
	// keep all rewrites inside the same worker deadline
	const { isChapterRewrite, rewriteSignal } = generatePodcastEpisodeSegmentOptions
	const { output: segmentDraft, usage } = await generateText({
		abortSignal: isChapterRewrite ? rewriteSignal : undefined,
		model: scoreModel(generatePodcastEpisodeSegmentOptions.litellmApiKey),
		output: Output.object({ schema: segmentSchema }),
		prompt: segmentPrompt.prompt,
		providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
		...promptTelemetry(segmentPrompt),
	}).catch(async (error: unknown) => {
		// bill a malformed reply even when the chapter falls back to earlier speech
		if (NoObjectGeneratedError.isInstance(error) && error.usage) {
			await onRejectedDraftCost?.(premiumModelCost(error.usage))
		}
		return throwScriptDraftError(error)
	})

	// map each chapter's Finding number back to its id, and price the call
	const segmentFindings = toSegmentFindings(generatePodcastEpisodeSegmentOptions)
	const chapters = segmentDraft.chapters.map(({ findingNumber, ...chapter }) => ({
		...chapter,
		findingId: toListedFindingId(findingNumber, segmentFindings),
	}))
	const costDollars = premiumModelCost(usage)
	return {
		scriptDraft: { transition: [], ...segmentDraft, chapters },
		costDollars,
	}
}

/**
 * Throws a schema mismatch as a RejectedScriptError that says what did not match, and any other error as it is.
 */
export function throwScriptDraftError(error: unknown): never {
	if (NoObjectGeneratedError.isInstance(error)) {
		const schemaReason = error.cause instanceof Error ? error.cause.message : error.message
		throw new RejectedScriptError(`the draft does not match the schema: ${schemaReason.slice(0, 500)}`)
	}
	throw error
}

/**
 * Returns the id of the Finding that a prompt listed under the number, or the number as text if the prompt listed none.
 */
export function toListedFindingId(findingNumber: number, listedFindings: PodcastEpisodeFinding[]): string {
	return listedFindings[findingNumber - 1]?.findingId ?? String(findingNumber)
}

/**
 * Writes drafts until a draft passes its checks, telling each draft why the draft before it was rejected.
 * Throws the last RejectedScriptError once the drafts run out.
 */
export async function writeCheckedScriptDraft<ScriptDraft>(
	writeScriptDraft: (scriptDraftAttempt: ScriptDraftAttempt) => Promise<ScriptDraft>,
): Promise<ScriptDraft> {
	// write a draft, and write the next draft with why this draft was rejected
	let rejectionReason: string | undefined
	for (let attempt = 1; ; attempt++) {
		try {
			return await writeScriptDraft({ rejectionReason, isLastScriptDraft: attempt >= SCRIPT_DRAFT_ATTEMPTS })
		} catch (error) {
			// retry only a rejected draft, and only while drafts are left
			if (!(error instanceof RejectedScriptError) || attempt >= SCRIPT_DRAFT_ATTEMPTS) {
				throw error
			}
			rejectionReason = error.message
		}
	}
}

/**
 * Builds the outline prompt from outline-podcast-episode.md.
 */
export async function buildOutlinePrompt({
	docsBlock,
	topicName,
	topicPrompt,
	topicMemoryPrompt,
	podcastEpisodeFindings,
	maxMinutes,
	rejectionReason,
}: GeneratePodcastEpisodeOutlineOptions): Promise<BuiltPrompt> {
	// fetch the outline template, and fill it with the Topic, the Findings, the hosts, and the limits
	const [{ template, name, registryPrompt }, currentDayBlock, outlineBlocks] = await Promise.all([
		fetchPromptTemplate("outline-podcast-episode"),
		loadCurrentDayContext(),
		loadPodcastEpisodeOutlineBlocks(),
	])
	const prompt = writePrompt(
		toTopicMemoryPromptTemplate(template, topicMemoryPrompt ?? ""),
		{
			topicName,
			topicPrompt,
			findingsBlock: toFindingsBlock(podcastEpisodeFindings),
			rejectionReason: rejectionReason ?? NO_REJECTION_REASON,
		},
		{
			hostsBlock: await toRecordingHostsBlock(docsBlock),
			currentDayBlock,
			topicMemoryBlock: topicMemoryPrompt ?? "",
			maxMinutes: String(maxMinutes),
			...outlineBlocks,
		},
	)
	return { prompt, name, registryPrompt }
}

/**
 * Builds one segment's prompt from its template, with the whole outline and the segment's own Findings.
 */
export async function buildSegmentPrompt(
	generatePodcastEpisodeSegmentOptions: GeneratePodcastEpisodeSegmentOptions,
): Promise<BuiltPrompt> {
	// fetch the segment template, and list the segment's own Findings
	const [{ template, name, registryPrompt }, currentDayBlock, segmentBlocks] = await Promise.all([
		fetchPromptTemplate("write-podcast-episode-segment"),
		loadCurrentDayContext(),
		loadPodcastEpisodeSegmentBlocks(toGoodbyeOpeningSentence()),
	])
	const {
		outline,
		segmentIndex,
		podcastEpisodeFindings,
		topicMemoryPrompt,
		sharedComments = [],
	} = generatePodcastEpisodeSegmentOptions
	const segmentFindings = toSegmentFindings(generatePodcastEpisodeSegmentOptions)
	const { chapterSharedComments, closingSharedComments } = toSharedCommentPlacements({
		sharedComments,
		outline,
		segmentIndex,
	})

	// write the prompt. the template's cold open and sign-off rules read the segment's number, the segment count,
	// and the goodbye's opening turns
	const prompt = writePrompt(
		toTopicMemoryPromptTemplate(template, topicMemoryPrompt ?? ""),
		{
			topicName: generatePodcastEpisodeSegmentOptions.topicName,
			topicPrompt: generatePodcastEpisodeSegmentOptions.topicPrompt,
			podcastEpisodeTitle: outline.title,
			outlineBlock: toOutlineBlock(outline, podcastEpisodeFindings),
			findingsBlock: toFindingsBlock(segmentFindings),
			chapterSharedCommentsBlock: toChapterSharedCommentsBlock(chapterSharedComments, segmentFindings),
			closingSharedCommentsBlock: toClosingSharedCommentsBlock(closingSharedComments),
			rejectionReason: generatePodcastEpisodeSegmentOptions.rejectionReason ?? NO_REJECTION_REASON,
			copiedPassage: generatePodcastEpisodeSegmentOptions.copiedPassage ?? NO_REJECTION_REASON,
		},
		{
			hostsBlock: await toRecordingHostsBlock(
				outline.docsBlock && segmentFindings.some(mentionsCarlNotesFeature) ? outline.docsBlock : undefined,
			),
			currentDayBlock,
			topicMemoryBlock: topicMemoryPrompt ?? "",
			chapterRewrite: generatePodcastEpisodeSegmentOptions.isChapterRewrite ? "yes" : "no",
			segmentNumber: String(segmentIndex + 1),
			segmentCount: String(outline.segments.length),
			...segmentBlocks,
		},
	)
	return { prompt, name, registryPrompt }
}

/**
 * Returns the first words of a text, up to the limit, cut at a word boundary.
 */
export function toLimitedWords(text: string, maxWords: number): string {
	const words = text.trim().split(/\s+/)
	return words.length <= maxWords ? text.trim() : words.slice(0, maxWords).join(" ")
}

// what a prompt reads about a Finding: its summary, its relevance explanation, and its stored content
export type FindingMaterial = { summary: string; relevanceExplanation: string; content: string }

/**
 * Returns what a prompt reads about a podcast episode's Finding: its Resource's snippet as the summary, its relevance
 * explanation, and its Resource's stored content limited to the words a prompt reads.
 */
export function toFindingMaterial(
	podcastEpisodeFinding: Pick<PodcastEpisodeFinding, "snippet" | "relevanceExplanation" | "content">,
): FindingMaterial {
	return {
		summary: podcastEpisodeFinding.snippet,
		relevanceExplanation: podcastEpisodeFinding.relevanceExplanation,
		content: toLimitedWords(podcastEpisodeFinding.content, MAX_RESOURCE_WORDS),
	}
}

/**
 * Returns the lines a prompt reads about a Finding: its summary, its relevance explanation, and its stored content,
 * each "none" if empty. The content is already limited to the words a prompt reads.
 */
export function toFindingMaterialLines({ summary, relevanceExplanation, content }: FindingMaterial): string[] {
	return [
		`summary: ${summary || "none"}`,
		`relevance explanation: ${relevanceExplanation || "none"}`,
		`stored content:\n${content || "none"}`,
	]
}

/**
 * Returns the goodbye's opening turns as a segment prompt quotes them, each named by its speaker and without end
 * punctuation.
 */
export function toGoodbyeOpeningSentence(): string {
	const quotedTurns = GOODBYE_OPENING_TURNS.map(
		(goodbyeOpeningTurn) =>
			`${PODCAST_EPISODE_SPEAKER_NAMES[goodbyeOpeningTurn.speaker]} saying "${toGoodbyeOpeningLine(goodbyeOpeningTurn)}"`,
	)
	return quotedTurns.join(" and ")
}

// the Findings that a segment's prompt lists. the segment's own, in the outline's order, each with its planned length
function toSegmentFindings({
	outline,
	segmentIndex,
	podcastEpisodeFindings,
}: GeneratePodcastEpisodeSegmentOptions): (PodcastEpisodeFinding & { minutes: number })[] {
	const outlinedChapters = outline.segments[segmentIndex]?.chapters ?? []
	return outlinedChapters.flatMap((outlinedChapter) => {
		const podcastEpisodeFinding = podcastEpisodeFindings.find(
			(finding) => finding.findingId === outlinedChapter.findingId,
		)
		return podcastEpisodeFinding ? [{ ...podcastEpisodeFinding, minutes: outlinedChapter.minutes }] : []
	})
}

// list the shared comments that go in this segment's chapters, each under its Finding's number in the segment's list
function toChapterSharedCommentsBlock(
	chapterSharedComments: PodcastSharedComment[],
	segmentFindings: PodcastEpisodeFinding[],
): string {
	if (chapterSharedComments.length === 0) {
		return NO_SHARED_COMMENTS
	}

	// each line names the Finding by its place in the segment
	return chapterSharedComments
		.map((sharedComment) => {
			const findingIndex = segmentFindings.findIndex(({ findingId }) => findingId === sharedComment.findingId)
			return `finding number ${findingIndex + 1}, ${toSharedCommentLine(sharedComment)}`
		})
		.join("\n")
}

// list the shared comments that go in the closing turns before the sign-off
function toClosingSharedCommentsBlock(closingSharedComments: PodcastSharedComment[]): string {
	return closingSharedComments.length === 0
		? NO_SHARED_COMMENTS
		: closingSharedComments.map(toSharedCommentLine).join("\n")
}

// list each Finding for a prompt under a number from 1. a draft names each Finding by that number
function toFindingsBlock(podcastEpisodeFindings: (PodcastEpisodeFinding & { minutes?: number })[]): string {
	return podcastEpisodeFindings
		.map((podcastEpisodeFinding, i) => {
			// list a planned length only in a segment's prompt
			const plannedWordCount = Math.round((podcastEpisodeFinding.minutes ?? 0) * PLANNED_WORDS_PER_MINUTE)
			const plannedLengthLines = podcastEpisodeFinding.minutes
				? [`planned length: about ${plannedWordCount} words`]
				: []
			return [
				`finding number: ${i + 1}`,
				`title: ${podcastEpisodeFinding.title}`,
				`source: ${podcastEpisodeFinding.sourceHost}`,
				...plannedLengthLines,
				...toFindingMaterialLines(toFindingMaterial(podcastEpisodeFinding)),
			].join("\n")
		})
		.join("\n\n---\n\n")
}

// list the outline's segments in order, each with its theme and its Findings' titles and planned lengths
function toOutlineBlock(outline: PodcastEpisodeOutline, podcastEpisodeFindings: PodcastEpisodeFinding[]): string {
	return outline.segments
		.map((segment, segmentIndex) => {
			// one line per chapter under its segment's theme
			const chapterLines = segment.chapters.map((chapter) => {
				// name each chapter by its Finding's title
				const findingTitle =
					podcastEpisodeFindings.find((finding) => finding.findingId === chapter.findingId)?.title ?? "untitled"
				return `  - ${findingTitle} (about ${chapter.minutes} minutes)`
			})
			return [`segment ${segmentIndex + 1}: ${segment.theme}`, ...chapterLines].join("\n")
		})
		.join("\n")
}
