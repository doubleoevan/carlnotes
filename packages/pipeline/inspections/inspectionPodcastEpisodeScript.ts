// the model calls that write an inspection podcast episode's script drafts and the prompts they send: the outline,
// which titles the episode and its planned chapters, and one segment call for each chapter, which writes the chapter's
// turns in its parts. a call returns its draft unchecked, with its cost
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type {
	InspectionFindingCounts,
	InspectionFindingImpact,
	InspectionFindingStatus,
} from "@carlnotes/contracts/inspectionFindings"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
	type InspectionFindingType,
	isPerformanceControlSubject,
} from "@carlnotes/contracts/inspections"
import { podcastEpisodeTurnPayload } from "@carlnotes/contracts/payloads"
import { toPodcastEpisodeSpeakersSentence } from "@carlnotes/contracts/podcastEpisodes"
import { aliasModelCost } from "@carlnotes/models/budget"
import { inspectionCallPrices, inspectionScriptCharge } from "@carlnotes/models/inspectionModelCalls"
import { toServedAlias } from "@carlnotes/models/litellmProxy"
import { inspectionScriptModel } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, NoObjectGeneratedError, Output } from "ai"
import { z } from "zod"
import {
	PLANNED_WORDS_PER_MINUTE,
	type ScriptCallResult,
	throwScriptDraftError,
	toGoodbyeOpeningSentence,
} from "../podcast/generatePodcastEpisodeScript"
import { loadPodcastEpisodeOutlineBlocks, loadPodcastEpisodeSegmentBlocks } from "../podcast/podcastEpisodePromptBlocks"
import { inspectionChapterMotions } from "../topicVideo/inspectionVisuals"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import type { InspectionPodcastEpisodePlan, PlannedInspectionChapter } from "./planInspectionPodcastEpisode"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

// what a prompt lists if a block has nothing in it
const NONE = "none"

// one Inspection Finding as the script prompts read it, and whether this Inspection found it first
export type ScriptInspectionFinding = {
	inspectionFindingId: string
	findingType: InspectionFindingType
	filePath: string
	symbolName: string
	// what goes wrong, the fix, and the impact
	mechanism: string
	fix: string
	impact: InspectionFindingImpact
	// its status after the comparison, a reopened finding's note, and whether it is new
	status: InspectionFindingStatus
	note: string | null
	isNew: boolean
}

// what every script call reads: the kind, the repository as owner/name, the architecture read, the plan, the
// findings it names, the Topic's active field notes newest first, and the key to bill
export type InspectionScriptInput = {
	isPrivateRepository?: boolean
	inspectionUpdate?: { commitCount: number | null; areas: string[] }
	inspectionKind: InspectionKind
	repositoryName: string
	architecture: InspectionArchitecture
	plan: InspectionPodcastEpisodePlan
	inspectionFindings: ScriptInspectionFinding[]
	// the background the hosts may draw on, and the key to bill
	fieldNotes: string[]
	litellmApiKey?: string
}

// the outline the first call writes: the episode's title and description, and a title for each planned chapter
const inspectionPodcastEpisodeOutlinePayload = z.object({
	title: z.string().trim().min(1),
	description: z.string().trim().min(1),
	chapterTitles: z.array(z.string().trim().min(1)),
})
export type InspectionPodcastEpisodeOutline = z.infer<typeof inspectionPodcastEpisodeOutlinePayload>

// one turn of an inspection chapter, with the components it names. a finding chapter's turns belong to its planned
// finding, so a turn names no file and no symbol
const inspectionTurnPayload = podcastEpisodeTurnPayload.extend({ componentNames: z.array(z.string()) })
export type InspectionTurn = z.infer<typeof inspectionTurnPayload>

// what one segment call writes for its chapter: its parts' turns, a finding chapter's highlight, the first chapter's
// cold open, and the last chapter's sign-off and goodbye
const inspectionChapterDraftPayload = z.object({
	coldOpen: z.array(podcastEpisodeTurnPayload).optional(),
	parts: z.array(z.object({ turns: z.array(inspectionTurnPayload) })),
	highlight: z
		.object({
			componentNames: z.array(z.string()),
			edges: z.array(z.object({ from: z.string(), to: z.string() })),
			motion: z.enum(inspectionChapterMotions),
		})
		.optional(),
	signOff: z.array(podcastEpisodeTurnPayload).optional(),
	goodbye: z.array(podcastEpisodeTurnPayload).optional(),
})
export type InspectionChapterDraft = z.infer<typeof inspectionChapterDraftPayload>

// one outline call: the script input, and why the previous draft was rejected
export type GenerateInspectionOutlineOptions = InspectionScriptInput & {
	rejectionReason?: string
	onRejectedDraftCost?: (dollars: number) => Promise<void>
}

// one segment call: what an outline call takes, the outline, and the index of the chapter to write
export type GenerateInspectionChapterOptions = GenerateInspectionOutlineOptions & {
	outline: InspectionPodcastEpisodeOutline
	chapterIndex: number
}

/**
 * Writes one draft of an inspection podcast episode's outline and returns it with what the model call cost.
 */
export async function generateInspectionPodcastEpisodeOutline(
	generateInspectionOutlineOptions: GenerateInspectionOutlineOptions,
): Promise<ScriptCallResult<InspectionPodcastEpisodeOutline>> {
	// the prompt, then the call
	const outlinePrompt = await buildInspectionOutlinePrompt(generateInspectionOutlineOptions)
	return sendScriptCall({
		litellmApiKey: generateInspectionOutlineOptions.litellmApiKey,
		onRejectedDraftCost: generateInspectionOutlineOptions.onRejectedDraftCost,
		schema: inspectionPodcastEpisodeOutlinePayload,
		builtPrompt: outlinePrompt,
	})
}

/**
 * Writes one draft of an inspection chapter's turns and returns it with what the model call cost.
 */
export async function generateInspectionChapterDraft(
	generateInspectionChapterOptions: GenerateInspectionChapterOptions,
): Promise<ScriptCallResult<InspectionChapterDraft>> {
	// the prompt, then the call
	const chapterPrompt = await buildInspectionChapterPrompt(generateInspectionChapterOptions)
	return sendScriptCall({
		litellmApiKey: generateInspectionChapterOptions.litellmApiKey,
		onRejectedDraftCost: generateInspectionChapterOptions.onRejectedDraftCost,
		schema: inspectionChapterDraftPayload,
		builtPrompt: chapterPrompt,
	})
}

// one script call at the effort that litellm-config.yaml sets for the script alias, with no effort of its own. both
// aliases' prices are read first so the call does not start if its spend could not be charged, and the draft is priced
// at the alias that served it, the fallback's if the proxy fell back
async function sendScriptCall<Draft>({
	litellmApiKey,
	schema,
	builtPrompt,
	onRejectedDraftCost,
}: {
	onRejectedDraftCost?: (dollars: number) => Promise<void>
	litellmApiKey?: string
	schema: z.ZodType<Draft>
	builtPrompt: BuiltPrompt
}): Promise<ScriptCallResult<Draft>> {
	// the aliases and their prices
	const { aiModel, aiModelAlias, fallbackAiModelAlias } = inspectionScriptModel(litellmApiKey)
	const [prices, fallbackPrices] = await Promise.all([
		inspectionCallPrices(aiModelAlias),
		fallbackAiModelAlias ? inspectionCallPrices(fallbackAiModelAlias) : undefined,
	])

	// Only the default script route can fall back to a different model.
	const servedPrices = (headers: Record<string, string> | undefined): typeof prices =>
		fallbackPrices && toServedAlias(headers, aiModelAlias) === fallbackAiModelAlias ? fallbackPrices : prices

	// the call, priced at the alias that served it
	const { output, usage, response } = await generateText({
		model: aiModel,
		output: Output.object({ schema }),
		prompt: builtPrompt.prompt,
		...PRIVATE_MODEL_OPTIONS,
	}).catch(async (error: unknown) => {
		// A draft with invalid output still used model tokens.
		if (NoObjectGeneratedError.isInstance(error) && error.usage && onRejectedDraftCost) {
			await onRejectedDraftCost(
				inspectionScriptCharge(aliasModelCost(error.usage, servedPrices(error.response?.headers))),
			)
		}
		return throwScriptDraftError(error)
	})
	return {
		scriptDraft: output,
		costDollars: inspectionScriptCharge(aliasModelCost(usage, servedPrices(response.headers))),
	}
}

// the inspection hosts prompt written with each host's speaker value, the show's name, and what the inspection read
async function toInspectionPodcastEpisodeHostsBlock({
	showNameValues,
	plan,
}: {
	showNameValues: ShowNameValues
	plan: InspectionPodcastEpisodePlan
}): Promise<string> {
	const { template } = await fetchPromptTemplate("inspection-podcast-episode-hosts")
	return writePrompt(
		template,
		{},
		{
			...showNameValues,
			inspectionReadScope: toInspectionReadScope(plan),
			podcastEpisodeSpeakers: toPodcastEpisodeSpeakersSentence(),
		},
	)
}

/**
 * Returns what the inspection read: the whole repository, or the picked modules if it left any module out.
 */
export function toInspectionReadScope(plan: Pick<InspectionPodcastEpisodePlan, "leftOutModulePaths">): string {
	return plan.leftOutModulePaths.length === 0 ? "the whole repository" : "only the modules the topic follower picked"
}

// the words of the show's name, Health Code, the CarlNotes <kind> podcast for <repository>
type ShowNameValues = { spokenRepositoryName: string; inspectionKindWord: string }

/**
 * Returns the words the show's name says: the repository's name without its owner as words the speech model reads
 * aloud, its dots, dashes, underscores, and camelCase humps as spaces and nothing but letters and digits kept, or
 * "repository" if no letter or digit is left, and the inspection kind in lowercase.
 */
export function toShowNameValues(inspectionKind: InspectionKind, repositoryName: string): ShowNameValues {
	const githubName = repositoryName.split("/").at(-1) ?? repositoryName
	const spokenRepositoryName = githubName
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/[^A-Za-z0-9]+/g, " ")
		.trim()
	return {
		spokenRepositoryName: spokenRepositoryName || "repository",
		inspectionKindWord: INSPECTION_KIND_NAMES[inspectionKind].toLowerCase(),
	}
}

/**
 * Builds the inspection outline prompt from inspection-podcast-episode-outline.md.
 */
export async function buildInspectionOutlinePrompt({
	inspectionKind,
	repositoryName,
	architecture,
	plan,
	inspectionFindings,
	fieldNotes,
	inspectionUpdate,
	rejectionReason,
}: GenerateInspectionOutlineOptions): Promise<BuiltPrompt> {
	// fetch the template, the day, the hosts, and the field notes block, empty for a Topic with none
	const showNameValues = toShowNameValues(inspectionKind, repositoryName)
	const [{ template, name, registryPrompt }, currentDayBlock, hostsBlock, fieldNotesBlock, outlineBlocks] =
		await Promise.all([
			fetchPromptTemplate("inspection-podcast-episode-outline"),
			loadCurrentDayContext(),
			toInspectionPodcastEpisodeHostsBlock({ showNameValues, plan }),
			writeInspectionFieldNotesBlock(fieldNotes),
			loadPodcastEpisodeOutlineBlocks(),
		])

	// the repository, the architecture, and the chapters are fenced, and the app's own numbers are not
	const prompt = writePrompt(
		template,
		{
			repositoryName,
			architectureBlock: toArchitectureBlock(architecture, plan, inspectionKind),
			inspectionUpdate: inspectionUpdate ? JSON.stringify(inspectionUpdate) : NONE,
			chaptersBlock: toChaptersBlock(plan, inspectionFindings),
			rejectionReason: rejectionReason ?? NONE,
		},
		{
			currentDayBlock,
			hostsBlock,
			fieldNotesBlock,
			...showNameValues,
			inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
			chapterCount: String(plan.chapters.length),
			countsBlock: toCountsBlock(plan.counts),
			leftOutFindingCount: String(plan.leftOutFindingCount),
			...outlineBlocks,
		},
	)
	return { prompt, name, registryPrompt }
}

/**
 * Builds one chapter's segment prompt from inspection-podcast-episode-segment.md, with the outline, the architecture,
 * the chapter's own finding, and for the last chapter's sign-off the narrated and the dismissed findings.
 */
export async function buildInspectionChapterPrompt(
	generateInspectionChapterOptions: GenerateInspectionChapterOptions,
): Promise<BuiltPrompt> {
	// fetch the template, the day, the hosts, and the field notes block, empty for a Topic with none
	const {
		inspectionKind,
		repositoryName,
		architecture,
		plan,
		inspectionFindings,
		outline,
		chapterIndex,
		rejectionReason,
	} = generateInspectionChapterOptions
	const showNameValues = toShowNameValues(inspectionKind, repositoryName)
	const [{ template, name, registryPrompt }, currentDayBlock, hostsBlock, fieldNotesBlock, segmentBlocks] =
		await Promise.all([
			fetchPromptTemplate("inspection-podcast-episode-segment"),
			loadCurrentDayContext(),
			toInspectionPodcastEpisodeHostsBlock({ showNameValues, plan }),
			writeInspectionFieldNotesBlock(generateInspectionChapterOptions.fieldNotes),
			loadPodcastEpisodeSegmentBlocks(toGoodbyeOpeningSentence()),
		])
	const plannedChapter = plan.chapters[chapterIndex]
	if (!plannedChapter) {
		throw new Error(`the inspection podcast episode has no chapter ${chapterIndex}`)
	}
	const isLastChapter = chapterIndex === plan.chapters.length - 1

	// the material is fenced, and the chapter's place, kind, and length are the app's own
	const prompt = writePrompt(
		template,
		{
			repositoryName,
			inspectionUpdate: generateInspectionChapterOptions.inspectionUpdate
				? JSON.stringify(generateInspectionChapterOptions.inspectionUpdate)
				: NONE,
			podcastEpisodeTitle: outline.title,
			outlineBlock: toOutlineBlock(plan, outline),
			architectureBlock: toArchitectureBlock(architecture, plan, inspectionKind),
			findingBlock: toChapterInspectionFindingBlock(plannedChapter, inspectionFindings),
			narratedFindingsBlock: isLastChapter ? toNarratedInspectionFindingsBlock(plan, inspectionFindings) : NONE,
			dismissedFindingsBlock: isLastChapter ? toDismissedInspectionFindingsBlock(plan, inspectionFindings) : NONE,
			rejectionReason: rejectionReason ?? NONE,
		},
		{
			currentDayBlock,
			hostsBlock,
			fieldNotesBlock,
			...showNameValues,
			inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
			chapterNumber: String(chapterIndex + 1),
			chapterCount: String(plan.chapters.length),
			chapterKind: plannedChapter.chapterKind,
			plannedWordCount: String(Math.round(plannedChapter.minutes * PLANNED_WORDS_PER_MINUTE)),
			countsBlock: toCountsBlock(plan.counts),
			leftOutFindingCount: String(plan.leftOutFindingCount),
			...segmentBlocks,
		},
	)
	return { prompt, name, registryPrompt }
}

// the comparison's counts as the cold open says them, or none on the Topic's first inspection podcast episode
function toCountsBlock(counts: InspectionFindingCounts | null): string {
	if (!counts) {
		return NONE
	}
	const { fixedCount, newCount, stillOpenCount, reopenedCount } = counts
	return `fixed: ${fixedCount}, new: ${newCount}, still open: ${stillOpenCount}, reopened: ${reopenedCount}`
}

// the architecture read as the prompts list it: the groups in order, the components with their roles, the edges, the
// risk places, and the modules the Inspection left out
function toArchitectureBlock(
	architecture: InspectionArchitecture,
	plan: InspectionPodcastEpisodePlan,
	inspectionKind: InspectionKind,
): string {
	// one line for each group, component, and edge
	const groupLines = architecture.groups.map((group) => `- ${group.name}: ${group.componentNames.join(", ")}`)
	const componentLines = architecture.components.map((component) =>
		inspectionKind === "quality"
			? [component.name, component.role, ...component.filePaths].join(" · ")
			: `- ${component.name}: ${component.role}`,
	)
	const edgeLines = architecture.edges.map((edge) => `- ${edge.from} to ${edge.to}: ${edge.label}`)
	const riskPlaceLines = plan.riskPlaces.map((riskPlace) => `- ${riskPlace.path}: ${riskPlace.description}`)

	// each list under its heading, or none
	return [
		`groups, in order:\n${toListText(groupLines)}`,
		`components:\n${toListText(componentLines)}`,
		`edges:\n${toListText(edgeLines)}`,
		`risk places:\n${toListText(riskPlaceLines)}`,
		`modules left out:\n${toListText(plan.leftOutModulePaths.map((modulePath) => `- ${modulePath}`))}`,
	].join("\n\n")
}

// the planned chapters in order, each with its kind and minutes, and a finding chapter with its finding
function toChaptersBlock(plan: InspectionPodcastEpisodePlan, inspectionFindings: ScriptInspectionFinding[]): string {
	return plan.chapters
		.map((plannedChapter, i) => {
			// the chapter's line, then its finding's fields under it
			const chapterLine = `chapter ${i + 1}: ${plannedChapter.chapterKind}, about ${plannedChapter.minutes} minutes`
			const inspectionFinding = toPlannedChapterInspectionFinding(plannedChapter, inspectionFindings)
			return inspectionFinding
				? `${chapterLine}\n${toInspectionFindingLines(inspectionFinding).join("\n")}`
				: chapterLine
		})
		.join("\n\n")
}

// the chapters' titles in order, each with its kind
function toOutlineBlock(plan: InspectionPodcastEpisodePlan, outline: InspectionPodcastEpisodeOutline): string {
	return plan.chapters
		.map((plannedChapter, i) => {
			const chapterTitle = outline.chapterTitles[i] ?? "untitled"
			return `chapter ${i + 1}, ${plannedChapter.chapterKind}: ${chapterTitle}`
		})
		.join("\n")
}

// a finding chapter's finding, or none for the architecture chapter
function toChapterInspectionFindingBlock(
	plannedChapter: PlannedInspectionChapter,
	inspectionFindings: ScriptInspectionFinding[],
): string {
	const inspectionFinding = toPlannedChapterInspectionFinding(plannedChapter, inspectionFindings)
	return inspectionFinding ? toInspectionFindingLines(inspectionFinding).join("\n") : NONE
}

// the narrated findings that the sign-off ties together, one line each
function toNarratedInspectionFindingsBlock(
	plan: InspectionPodcastEpisodePlan,
	inspectionFindings: ScriptInspectionFinding[],
): string {
	// one line for each finding chapter's finding
	const narratedFindingLines = plan.chapters.flatMap((chapter) => {
		const inspectionFinding = toPlannedChapterInspectionFinding(chapter, inspectionFindings)
		return inspectionFinding
			? [
					`- ${inspectionFinding.impact} impact, ${toFindingTypeWords(inspectionFinding.findingType)}: ${inspectionFinding.mechanism}`,
				]
			: []
	})
	return toListText(narratedFindingLines)
}

// the dismissed findings that name this Inspection, which the sign-off mentions, one line each
function toDismissedInspectionFindingsBlock(
	plan: InspectionPodcastEpisodePlan,
	inspectionFindings: ScriptInspectionFinding[],
): string {
	// one line for each dismissed finding the plan names
	const dismissedFindingLines = plan.dismissedMentionFindingIds.flatMap((inspectionFindingId) => {
		const inspectionFinding = inspectionFindings.find(
			(listedInspectionFinding) => listedInspectionFinding.inspectionFindingId === inspectionFindingId,
		)
		return inspectionFinding
			? [`- ${toFindingTypeWords(inspectionFinding.findingType)}: ${inspectionFinding.mechanism}`]
			: []
	})
	return toListText(dismissedFindingLines)
}

// a finding chapter's finding, or undefined for the architecture chapter
function toPlannedChapterInspectionFinding(
	plannedChapter: PlannedInspectionChapter,
	inspectionFindings: ScriptInspectionFinding[],
): ScriptInspectionFinding | undefined {
	if (plannedChapter.chapterKind !== "finding") {
		return undefined
	}
	return inspectionFindings.find(
		(inspectionFinding) => inspectionFinding.inspectionFindingId === plannedChapter.inspectionFindingId,
	)
}

// a finding's fields, one to a line, with a reopened finding's note
function toInspectionFindingLines(inspectionFinding: ScriptInspectionFinding): string[] {
	// a new finding says new in place of its open status
	const statusText = inspectionFinding.isNew ? "new" : inspectionFinding.status
	return [
		`impact: ${inspectionFinding.impact}`,
		`kind: ${toFindingTypeWords(inspectionFinding.findingType)}`,
		`status: ${statusText}`,
		`file path: ${inspectionFinding.filePath}`,
		`symbol name: ${inspectionFinding.symbolName}`,
		`what goes wrong: ${inspectionFinding.mechanism}`,
		`the fix: ${inspectionFinding.fix}`,
		...(inspectionFinding.status === "reopened" && inspectionFinding.note ? [`note: ${inspectionFinding.note}`] : []),
	]
}

// a finding type in plain lowercase words, so a host never reads the camelCase name
function toFindingTypeWords(findingType: InspectionFindingType): string {
	const words = findingType.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
	const subject = FINDING_TYPE_SUBJECTS[findingType]
	return isPerformanceControlSubject(subject) ? `${INSPECTION_SUBJECT_NAMES[subject]} · ${words}` : words
}

// lines as a list, or none if empty
function toListText(lines: string[]): string {
	return lines.length ? lines.join("\n") : NONE
}
