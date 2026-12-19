import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspectionKinds"
// an inspection podcast episode's script as its workflow's activities write it: the outline, each chapter, and the saved
// script, with each call's cost added to the podcast episode's
import type { PodcastEpisodeChapterScript, PodcastEpisodeTurn } from "@carlnotes/contracts/payloads"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { and, eq, inArray } from "drizzle-orm"
import { writeCheckedScriptDraft } from "../podcast/generatePodcastEpisodeScript"
import { stageInspectionRevision } from "../podcast/inspectionRevision"
import { RejectedScriptError, toSignOffTurns } from "../podcast/podcastEpisodeScript"
import { addPodcastEpisodeCost, loadSavedPodcastEpisodeScript } from "../podcast/writePodcastEpisodeScript"
import type { InspectionFindingHighlight } from "../topicVideo/inspectionVisuals"
import { loadInspectionFieldNoteTexts } from "./inspectionFieldNotes"
import {
	generateInspectionChapterDraft,
	generateInspectionPodcastEpisodeOutline,
	type InspectionPodcastEpisodeOutline,
	type InspectionScriptInput,
	type ScriptInspectionFinding,
} from "./inspectionPodcastEpisodeScript"
import {
	toChapterMappingFailureReason,
	toCheckedInspectionChapter,
	toCheckedInspectionOutline,
} from "./inspectionScriptChecks"
import { loadPinnedInspection, toPinnedCheckpointStore } from "./inspectionStages"
import {
	type InspectionPodcastEpisodePlan,
	inspectionChapterScope,
	readReportChapters,
} from "./planInspectionPodcastEpisode"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { scriptJournalBackground } from "./repositoryJournalReads"

// what a script call needs: the Inspection, its podcast episode, the user the call bills, and the plan
export type InspectionScriptCallOptions = {
	replaceInterim?: boolean
	inspectionId: string
	podcastEpisodeId: string
	billedUserId: string
	plan: InspectionPodcastEpisodePlan
}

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
	chapterTitles: string[]
	findingHighlights: Record<string, InspectionFindingHighlight>
}

// what the save takes: the podcast episode, the plan its chapters are checked against, and the written chapters
export type SaveInspectionScriptOptions = {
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
	const savedPodcastEpisode = await loadSavedPodcastEpisodeScript(scriptCallOptions.podcastEpisodeId)
	if (savedPodcastEpisode) {
		return {
			title: savedPodcastEpisode.title ?? "",
			description: savedPodcastEpisode.description ?? "",
			chapterTitles: [],
		}
	}

	// write the outline's drafts, and record each draft's cost before it is checked
	const scriptInput = await loadInspectionScriptInput(scriptCallOptions)
	let draftNumber = 0
	const outline = await writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) => {
		const { scriptDraft, costDollars } = await generateInspectionPodcastEpisodeOutline({
			...scriptInput,
			podcastEpisodeId: scriptCallOptions.podcastEpisodeId,
			draftNumber: ++draftNumber,
			onRejectedDraftCost: (dollars) => addPodcastEpisodeCost(scriptCallOptions.podcastEpisodeId, dollars),
			rejectionReason,
		})
		if (costDollars) {
			await addPodcastEpisodeCost(scriptCallOptions.podcastEpisodeId, costDollars)
		}
		return toCheckedInspectionOutline({
			outline: scriptDraft,
			plannedChapters: scriptCallOptions.plan.chapters,
			isLastScriptDraft,
		})
	})

	// save the title and the description while the status is still recording
	await db
		.update(podcastEpisodes)
		.set(
			scriptInput.isPrivateRepository
				? {
						title: "Private Health Code inspection",
						description: null,
						privateInspectionTitle: outline.title,
						privateInspectionDescription: outline.description,
					}
				: { title: outline.title, description: outline.description },
		)
		.where(eq(podcastEpisodes.id, scriptCallOptions.podcastEpisodeId))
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
	let draftNumber = 0
	const checkedChapter = await writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) => {
		const generateOptions = {
			...scriptInput,
			podcastEpisodeId: scriptCallOptions.podcastEpisodeId,
			draftNumber: ++draftNumber,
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
	})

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
	const savedPodcastEpisode = await loadSavedPodcastEpisodeScript(podcastEpisodeId)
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
	await db.update(podcastEpisodes).set({ script: podcastEpisodeScript }).where(eq(podcastEpisodes.id, podcastEpisodeId))
	return { chapterTitles: scriptChapters.map((chapter) => chapter.title), findingHighlights }
}

/**
 * Writes a script from accepted findings without another model request.
 */
export async function narrateStoredInspection({
	replaceInterim,
	inspectionId,
	podcastEpisodeId,
	plan,
}: InspectionScriptCallOptions): Promise<SavedInspectionScript> {
	const pinned = await loadPinnedInspection(inspectionId)
	const inspectionKindName = INSPECTION_KIND_NAMES[pinned.inspectionKind]
	const title = `${inspectionKindName} Inspection`
	// Prefer the wording saved with the report. Older receipts only recorded membership.
	const publishedFindings = await readReportChapters(inspectionId)
	const findings = publishedFindings?.every((finding) => finding.mechanism && finding.fix)
		? publishedFindings
		: await loadScriptInspectionFindings(pinned, plan, true)
	// Keep private repository names and paths out of titles and descriptions.
	await db
		.update(podcastEpisodes)
		.set({ title, description: "Open the report for coverage and Fix Prompts." })
		.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.status, "recording")))
	const writtenChapters = plan.chapters.map((plannedChapter, index): WrittenInspectionChapter => {
		const findingId = plannedChapter.chapterKind === "finding" ? plannedChapter.inspectionFindingId : undefined
		const issue = findings.find((scriptFinding) => scriptFinding.inspectionFindingId === findingId)
		// Keep the original evidence and avoid making a clean bill of health from an empty read.
		const turns: PodcastEpisodeTurn[] =
			issue?.mechanism && issue.fix
				? [
						{ speaker: "host", text: issue.mechanism },
						{ speaker: "cohost", text: issue.fix },
					]
				: [
						{ speaker: "host", text: "The report shows how much of this repository Carl could check." },
						{ speaker: "cohost", text: "Check the coverage before drawing conclusions about any area." },
					]
		return {
			chapter: {
				findingId: null,
				chapterKind: plannedChapter.chapterKind,
				...(findingId ? { inspectionFindingId: findingId } : {}),
				title: findingId ? `Issue ${index + 1}` : "Coverage",
				turns,
				parts: [{ turnCount: turns.length }],
			},
			coldOpen: [{ speaker: "host", text: `Here is what we found in this ${title}.` }],
			signOff: [{ speaker: "cohost", text: "Open the report to see the evidence and the Fix Prompts." }],
			goodbye: [{ speaker: "host", text: "Thanks for listening." }],
			highlight: null,
		}
	})
	// Record the later edition off the public row until all of its clips are ready.
	if (replaceInterim) {
		const revision = await stageInspectionRevision(
			inspectionId,
			podcastEpisodeId,
			toInspectionPodcastEpisodeScript(writtenChapters),
		)
		if (revision) {
			return {
				chapterTitles: revision.segments.flatMap((segment) => segment.chapters.map((chapter) => chapter.title)),
				findingHighlights: {},
			}
		}
	}
	return saveInspectionPodcastEpisodeScript({ podcastEpisodeId, plan, writtenChapters })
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

// load what a script call reads: the kind, the repository, the architecture read on the checkpoint, the findings the
// plan names, the Topic's active field notes with the repository Journal's Takeaways, and the key to bill
async function loadInspectionScriptInput({
	inspectionId,
	billedUserId,
	plan,
}: Omit<InspectionScriptCallOptions, "podcastEpisodeId">): Promise<InspectionScriptInput> {
	// the pinned Inspection, its checkpoint, its findings, its Topic's field notes, the repository Journal, and the key
	const pinned = await loadPinnedInspection(inspectionId)
	const [checkpoint, inspectionFindings, fieldNotes, journal, litellmApiKey] = await Promise.all([
		toPinnedCheckpointStore(pinned, 0).read(),
		loadScriptInspectionFindings(pinned, plan),
		pinned.inspectionKind === "upgrades" ? [] : loadInspectionFieldNoteTexts(pinned.topicId),
		scriptJournalBackground(inspectionId, pinned.topicId, pinned.ownerId),
		loadOrProvisionUserLiteLLMKey(billedUserId),
	])

	// the repository as owner/name, and an empty read if the pass stored none
	const { githubOwner, githubName } = pinned.repository
	const scopeOnly = pinned.inspectionKind === "upgrades" && !inspectionFindings.length
	return {
		inspectionKind: pinned.inspectionKind,
		repositoryName: `${githubOwner}/${githubName}`,
		inspectionUpdate: scopeOnly ? undefined : checkpoint?.inspectionUpdate,
		isPrivateRepository: pinned.repository.visibility !== "public",
		architecture: scopeOnly ? EMPTY_ARCHITECTURE : (checkpoint?.architecture?.read ?? EMPTY_ARCHITECTURE),
		plan,
		inspectionFindings,
		fieldNotes: [...fieldNotes, ...journal],
		litellmApiKey,
	}
}

// the Inspection Findings the plan names: each finding chapter's, and each dismissed one it mentions
async function loadScriptInspectionFindings(
	{ inspectionId, topicId, inspectionKind }: Awaited<ReturnType<typeof loadPinnedInspection>>,
	plan: InspectionPodcastEpisodePlan,
	fromStoredReport = false,
): Promise<ScriptInspectionFinding[]> {
	// no finding to read for an Inspection with nothing to narrate and nothing to mention
	const chapterFindingIds = plan.chapters.flatMap((chapter) =>
		chapter.chapterKind === "finding" ? [chapter.inspectionFindingId] : [],
	)
	const inspectionFindingIds = [...chapterFindingIds, ...plan.dismissedMentionFindingIds]
	if (inspectionFindingIds.length === 0) {
		return []
	}

	// the rows, with whether this Inspection found each first
	const findingRows = await db
		.select({
			inspectionFindingId: inspectionFindings.id,
			findingType: inspectionFindings.findingType,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
			fix: inspectionFindings.fix,
			impact: inspectionFindings.impact,
			status: inspectionFindings.status,
			note: inspectionFindings.note,
			firstInspectionId: inspectionFindings.firstInspectionId,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(inspectionFindings.id, inspectionFindingIds),
				await inspectionChapterScope(inspectionId, topicId, inspectionKind, fromStoredReport),
			),
		)
	if (findingRows.length !== new Set(inspectionFindingIds).size) {
		throw new Error("Inspection chapter evidence changed")
	}
	return findingRows.map(({ firstInspectionId, ...findingRow }) => ({
		...findingRow,
		note: inspectionKind === "upgrades" ? null : findingRow.note,
		isNew: firstInspectionId === inspectionId,
	}))
}
