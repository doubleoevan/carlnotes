import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspectionKinds"
// an inspection podcast episode's script as its workflow's activities write it: the outline, each chapter, and the saved
// script, with each call's cost added to the podcast episode's
import type { PodcastEpisodeChapterScript, PodcastEpisodeTurn } from "@carlnotes/contracts/payloads"
import { PODCAST_EPISODE_TITLE_MAX_CHARS, type PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { and, eq, isNull } from "drizzle-orm"
import { readInspectionRevision, stageInspectionRevision } from "../podcast/inspectionRevision"
import { RejectedScriptError, toClippedText, toSignOffTurns } from "../podcast/podcastEpisodeScript"
import { addPodcastEpisodeCost, loadSavedPodcastEpisodeScript } from "../podcast/writePodcastEpisodeScript"
import type { InspectionFindingHighlight } from "../topicVideo/inspectionVisuals"
import { requestInspectionScript } from "./inspectionMediaAccess"
import {
	generateInspectionChapterDraft,
	generateInspectionPodcastEpisodeOutline,
	type InspectionPodcastEpisodeOutline,
} from "./inspectionPodcastEpisodeScript"
import {
	findingChapterTitle,
	toChapterMappingFailureReason,
	toCheckedInspectionChapter,
	toCheckedInspectionOutline,
} from "./inspectionScriptChecks"
import {
	type InspectionScriptCallOptions,
	loadInspectionScriptInput,
	loadScriptInspectionFindings,
	writeInspectionPart,
} from "./inspectionScriptInput"
import { loadPinnedInspection } from "./inspectionStages"
import { type InspectionPodcastEpisodePlan, readReportChapters } from "./planInspectionPodcastEpisode"
import { toSpokenEvidence } from "./serverPlaceholders"

export type { InspectionScriptCallOptions } from "./inspectionScriptInput"

// one chapter's call: the outline, and the index of the chapter to write
export type WriteInspectionChapterOptions = InspectionScriptCallOptions & {
	outline: InspectionPodcastEpisodeOutline
	chapterIndex: number
}

// a written chapter as the script stores it, with the cold open, sign-off, and goodbye it brings, and a finding
// chapter's highlight
export type WrittenInspectionChapter = {
	chapter: PodcastEpisodeChapterScript
	coldOpen: PodcastEpisodeTurn[]
	signOff: PodcastEpisodeTurn[]
	goodbye: PodcastEpisodeTurn[]
	highlight: InspectionFindingHighlight | null
}

// what the saved script returns: each chapter's title in order, and each narrated finding's highlight by its id
export type SavedInspectionScript = {
	pendingScript?: boolean
	keepInterim?: boolean
	chapterTitles: string[]
	findingHighlights: Record<string, InspectionFindingHighlight>
}

// what the save takes: the podcast episode, the plan its chapters are checked against, and the written chapters
export type SaveInspectionScriptOptions = {
	revision?: { inspectionId: string; outline: InspectionPodcastEpisodeOutline }
	podcastEpisodeId: string
	plan: InspectionPodcastEpisodePlan
	writtenChapters: WrittenInspectionChapter[]
}

/**
 * Writes the outline and saves its title and description on the row. A recording that already saved its script
 * writes nothing and returns an outline with no chapter title, so no chapter is written either. Throws a
 * RejectedScriptError if the last draft fails.
 */
export async function outlineInspectionPodcastEpisode(
	scriptCallOptions: InspectionScriptCallOptions,
): Promise<InspectionPodcastEpisodeOutline> {
	// a saved script is kept, because its chapters were recorded from it
	const staged = scriptCallOptions.replaceInterim
		? await readInspectionRevision(scriptCallOptions.inspectionId, scriptCallOptions.podcastEpisodeId)
		: null
	if (staged?.titles) {
		return { ...staged.titles, description: staged.titles.description ?? "", chapterTitles: [] }
	}
	// Reuse the public script only for an initial recording.
	const savedPodcastEpisode = scriptCallOptions.replaceInterim
		? null
		: await loadSavedPodcastEpisodeScript(scriptCallOptions.podcastEpisodeId)
	if (savedPodcastEpisode) {
		return {
			title: savedPodcastEpisode.title ?? "",
			description: savedPodcastEpisode.description ?? "",
			chapterTitles: [],
		}
	}

	// write the outline's drafts, and record each draft's cost before it is checked
	const scriptInput = await loadInspectionScriptInput(scriptCallOptions)
	const outline = await writeInspectionPart(
		scriptCallOptions,
		scriptInput,
		undefined,
		async ({ rejectionReason, isLastScriptDraft, draftNumber }) => {
			const { scriptDraft, costDollars } = await generateInspectionPodcastEpisodeOutline({
				...scriptInput,
				podcastEpisodeId: scriptCallOptions.podcastEpisodeId,
				draftNumber,
				onRejectedDraftCost: (dollars) => addPodcastEpisodeCost(scriptCallOptions.podcastEpisodeId, dollars),
				rejectionReason,
			})
			if (costDollars) {
				await addPodcastEpisodeCost(scriptCallOptions.podcastEpisodeId, costDollars)
			}
			return toCheckedInspectionOutline({
				outline: scriptDraft,
				plannedChapters: scriptCallOptions.plan.chapters,
				findingTitles: new Map(
					scriptInput.inspectionFindings.map((finding) => [
						finding.inspectionFindingId,
						findingChapterTitle(finding.title, finding.mechanism),
					]),
				),
				isLastScriptDraft,
			})
		},
	)

	// Keep the old metadata visible until the replacement audio is ready.
	if (scriptCallOptions.replaceInterim) {
		return outline
	}
	// Prevent a timed-out outline from overwriting a saved or published interim.
	await db
		.update(podcastEpisodes)
		.set(episodeTitles(outline, scriptInput.isPrivateRepository))
		.where(
			and(
				eq(podcastEpisodes.id, scriptCallOptions.podcastEpisodeId),
				eq(podcastEpisodes.status, "recording"),
				isNull(podcastEpisodes.script),
			),
		)
	return outline
}

/**
 * Writes one chapter's turns in its parts, and returns it as the script stores it. Throws a RejectedScriptError if the
 * last draft leaves a part of the chapter with no turn, because a planned chapter is never dropped.
 */
export async function writeInspectionPodcastEpisodeChapter({
	outline,
	chapterIndex,
	...scriptCallOptions
}: WriteInspectionChapterOptions): Promise<WrittenInspectionChapter> {
	// the planned chapter and a finding chapter's finding
	const scriptInput = await loadInspectionScriptInput(scriptCallOptions)
	const { chapters } = scriptCallOptions.plan
	const plannedChapter = chapters[chapterIndex]
	if (!plannedChapter) {
		throw new Error(`the inspection podcast episode has no chapter ${chapterIndex}`)
	}
	const inspectionFindingId = plannedChapter.chapterKind === "finding" ? plannedChapter.inspectionFindingId : undefined

	// write the chapter's drafts, and record each draft's cost before it is checked
	const checkedChapter = await writeInspectionPart(
		scriptCallOptions,
		scriptInput,
		chapterIndex,
		async ({ rejectionReason, isLastScriptDraft, draftNumber }) => {
			const generateOptions = {
				...scriptInput,
				podcastEpisodeId: scriptCallOptions.podcastEpisodeId,
				draftNumber,
				outline,
				chapterIndex,
				rejectionReason,
				onRejectedDraftCost: (dollars: number) => addPodcastEpisodeCost(scriptCallOptions.podcastEpisodeId, dollars),
			}
			const { scriptDraft, costDollars } = await generateInspectionChapterDraft(generateOptions)
			if (costDollars) {
				await addPodcastEpisodeCost(scriptCallOptions.podcastEpisodeId, costDollars)
			}
			return toCheckedInspectionChapter({
				chapterDraft: scriptDraft,
				plannedChapter,
				architecture: scriptInput.architecture,
				isFirstChapter: chapterIndex === 0,
				isLastChapter: chapterIndex === chapters.length - 1,
				isLastScriptDraft,
			})
		},
	)

	// the chapter as the script stores it, its turns in order with each part's turn count
	const { partTurns, ...bookends } = checkedChapter
	const chapter = {
		findingId: null,
		chapterKind: plannedChapter.chapterKind,
		...(inspectionFindingId && { inspectionFindingId }),
		title: outline.chapterTitles[chapterIndex] ?? "",
		turns: partTurns.flat(),
		parts: partTurns.map((turns) => ({ turnCount: turns.length })),
	}
	return { chapter, ...bookends }
}

/**
 * Builds the script from the written chapters and saves it on the row, and returns its chapters' titles and each
 * narrated finding's highlight. A script the row already holds stays as it is. Throws a RejectedScriptError if the
 * chapters are not the planned ones in order, so no planned finding publishes without its chapter.
 */
export async function saveInspectionPodcastEpisodeScript({
	revision,
	podcastEpisodeId,
	plan,
	writtenChapters,
}: SaveInspectionScriptOptions): Promise<SavedInspectionScript> {
	// the highlights of the chapters written in this run
	const findingHighlights = Object.fromEntries(
		writtenChapters.flatMap(({ chapter, highlight }) =>
			chapter.inspectionFindingId && highlight ? [[chapter.inspectionFindingId, highlight]] : [],
		),
	)

	// a saved script is never written over, because its chapters were recorded from it
	const savedPodcastEpisode = revision
		? await readInspectionRevision(revision.inspectionId, podcastEpisodeId)
		: await loadSavedPodcastEpisodeScript(podcastEpisodeId)
	if (savedPodcastEpisode) {
		const savedChapters = savedPodcastEpisode.script.segments.flatMap((segment) => segment.chapters)
		return { chapterTitles: savedChapters.map((chapter) => chapter.title), findingHighlights }
	}

	// the script check: the chapters are the planned ones in order
	const scriptChapters = writtenChapters.map(({ chapter }) => chapter)
	const mappingFailureReason = toChapterMappingFailureReason(plan.chapters, scriptChapters)
	if (mappingFailureReason) {
		throw new RejectedScriptError(mappingFailureReason)
	}

	// write the script
	const podcastEpisodeScript = toInspectionPodcastEpisodeScript(writtenChapters)
	if (revision) {
		const pinned = await loadPinnedInspection(revision.inspectionId)
		const titles = episodeTitles(revision.outline, pinned.repository.visibility !== "public")
		const staged = await stageInspectionRevision(revision.inspectionId, podcastEpisodeId, podcastEpisodeScript, titles)
		// Reject a retired or removed recording.
		if (!staged) {
			throw Error("Inspection recording no longer eligible")
		}
		return {
			chapterTitles: staged.segments.flatMap((segment) => segment.chapters.map((chapter) => chapter.title)),
			findingHighlights,
		}
	}
	await db.update(podcastEpisodes).set({ script: podcastEpisodeScript }).where(eq(podcastEpisodes.id, podcastEpisodeId))
	return { chapterTitles: scriptChapters.map((chapter) => chapter.title), findingHighlights }
}

// Keep private descriptions and titles in encrypted columns for either edition.
function episodeTitles(
	outline: Pick<InspectionPodcastEpisodeOutline, "title" | "description">,
	isPrivate = false,
): NonNullable<Parameters<typeof stageInspectionRevision>[3]> {
	return isPrivate
		? {
				title: "Private Health Code inspection",
				description: null,
				privateInspectionTitle: outline.title,
				privateInspectionDescription: outline.description,
			}
		: { title: outline.title, description: outline.description }
}

/**
 * Writes a script from accepted findings without another model request.
 */
export async function narrateStoredInspection({
	inspectionId,
	podcastEpisodeId,
	plan,
}: InspectionScriptCallOptions): Promise<SavedInspectionScript> {
	const pinned = await loadPinnedInspection(inspectionId)
	const inspectionKindName = INSPECTION_KIND_NAMES[pinned.inspectionKind]
	// Persist recovery before any template can become playable.
	await requestInspectionScript(inspectionId, pinned.topicId)
	// Skip synthesis when an earlier interim is still available.
	const [existingEpisode] = await db
		.select({ status: podcastEpisodes.status })
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	// Preserve a published or removed episode.
	if (existingEpisode?.status === "published" || existingEpisode?.status === "removed") {
		return { keepInterim: true, pendingScript: true, chapterTitles: [], findingHighlights: {} }
	}
	// Prefer the wording saved with the report. Older receipts only recorded membership.
	const publishedFindings = await readReportChapters(inspectionId)
	const findings = toSpokenEvidence(
		publishedFindings?.every((finding) => finding.mechanism && finding.fix && finding.title)
			? publishedFindings
			: await loadScriptInspectionFindings(pinned, plan, true),
	)
	// Name the episode for its lead finding, including before enrichment is available.
	const lead = plan.chapters[0]
	const inspectionFinding =
		lead?.chapterKind === "finding"
			? findings.find((row) => row.inspectionFindingId === lead.inspectionFindingId)
			: null
	const title = inspectionFinding
		? findingChapterTitle(inspectionFinding.title, inspectionFinding.mechanism)
		: `What the ${inspectionKindName.toLowerCase()} review covered in ${pinned.repository.githubName}`
	// Store private episode metadata only in the encrypted fields.
	await db
		.update(podcastEpisodes)
		.set(
			episodeTitles(
				{
					title: toClippedText(title, PODCAST_EPISODE_TITLE_MAX_CHARS),
					description: "Open the report for coverage and Fix Prompts.",
				},
				pinned.repository.visibility !== "public",
			),
		)
		.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.status, "recording")))
	const writtenChapters = plan.chapters.map((plannedChapter): WrittenInspectionChapter => {
		const inspectionFindingId =
			plannedChapter.chapterKind === "finding" ? plannedChapter.inspectionFindingId : undefined
		const inspectionFinding = findings.find(
			(scriptFinding) => scriptFinding.inspectionFindingId === inspectionFindingId,
		)
		// Keep the original evidence and avoid making a clean bill of health from an empty read.
		const turns: PodcastEpisodeTurn[] =
			inspectionFinding?.mechanism && inspectionFinding.fix
				? [
						{ speaker: "host", text: inspectionFinding.mechanism },
						{ speaker: "cohost", text: inspectionFinding.fix },
					]
				: [
						{ speaker: "host", text: "The report shows how much of this repository Carl could check." },
						{ speaker: "cohost", text: "Check the coverage before drawing conclusions about any area." },
					]
		return {
			chapter: {
				findingId: null,
				chapterKind: plannedChapter.chapterKind,
				...(inspectionFindingId ? { inspectionFindingId } : {}),
				title: inspectionFindingId
					? findingChapterTitle(inspectionFinding?.title, inspectionFinding?.mechanism)
					: "Coverage",
				turns,
				parts: [{ turnCount: turns.length }],
			},
			coldOpen: [
				{ speaker: "host", text: `Here is what we found in this ${inspectionKindName.toLowerCase()} review.` },
			],
			signOff: [{ speaker: "cohost", text: "Open the report to see the evidence and the Fix Prompts." }],
			goodbye: [{ speaker: "host", text: "Thanks for listening." }],
			highlight: null,
		}
	})
	// Save only the first interim. A replacement always goes through the writer.
	const saved = await saveInspectionPodcastEpisodeScript({ podcastEpisodeId, plan, writtenChapters })
	return { ...saved, pendingScript: true }
}

// the script of the written chapters: one segment with no transition, the first chapter's cold open, and the last
// chapter's sign-off with the goodbye's opening turns and its goodbye
function toInspectionPodcastEpisodeScript(writtenChapters: WrittenInspectionChapter[]): PodcastEpisodeScript {
	const lastChapter = writtenChapters.at(-1)
	return {
		coldOpen: writtenChapters[0]?.coldOpen ?? [],
		segments: [{ transition: [], chapters: writtenChapters.map(({ chapter }) => chapter) }],
		signOff: toSignOffTurns({ signOff: lastChapter?.signOff, goodbye: lastChapter?.goodbye }),
	}
}
