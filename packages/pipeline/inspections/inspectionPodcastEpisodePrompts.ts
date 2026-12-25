// the prompts that an inspection podcast episode's script calls send: the outline prompt, each chapter's segment
// prompt, the hosts block with the show's name, and the blocks that list the architecture, the chapters, and the
// findings
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingCounts } from "@carlnotes/contracts/inspectionFindings"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
	type InspectionFindingType,
	isPerformanceControlSubject,
} from "@carlnotes/contracts/inspections"
import { toPodcastEpisodeSpeakersSentence } from "@carlnotes/contracts/podcastEpisodes"
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { PLANNED_WORDS_PER_MINUTE, toGoodbyeOpeningSentence } from "../podcast/generatePodcastEpisodeScript"
import { loadPodcastEpisodeOutlineBlocks, loadPodcastEpisodeSegmentBlocks } from "../podcast/podcastEpisodePromptBlocks"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import type {
	GenerateInspectionChapterOptions,
	GenerateInspectionOutlineOptions,
	InspectionPodcastEpisodeOutline,
	ScriptInspectionFinding,
} from "./inspectionPodcastEpisodeScript"
import type { InspectionPodcastEpisodePlan, PlannedInspectionChapter } from "./planInspectionPodcastEpisode"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

// what a prompt lists if a block has nothing in it
const NONE = "none"

// the inspection hosts prompt written with each host's speaker value, the show's name, and what the inspection read
async function toInspectionPodcastEpisodeHostsBlock({
	showNameValues,
	plan,
}: {
	showNameValues: ShowNameValues
	plan: InspectionPodcastEpisodePlan
}): Promise<string> {
	const [{ template }, showMentionsBlock] = await Promise.all([
		fetchPromptTemplate("inspection-podcast-episode-hosts"),
		loadPromptFragment("podcast-show-mentions"),
	])
	return writePrompt(
		template,
		{},
		{
			...showNameValues,
			inspectionReadScope: toInspectionReadScope(plan),
			showMentionsBlock,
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
		...(inspectionFinding.title ? [`title: ${inspectionFinding.title}`] : []),
		...(inspectionFinding.severityRank != null ? [`severity rank: ${inspectionFinding.severityRank}`] : []),
		`what goes wrong: ${inspectionFinding.mechanism}`,
		`the fix: ${inspectionFinding.fix}`,
		...(inspectionFinding.status === "reopened" && inspectionFinding.note ? [`note: ${inspectionFinding.note}`] : []),
	]
}

// a finding type in plain lowercase words, so a host never reads the camelCase name, after its subject's name if it is
// an AI guardrails or Worker reliability finding
function toFindingTypeWords(findingType: InspectionFindingType): string {
	const words = findingType.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
	const subject = FINDING_TYPE_SUBJECTS[findingType]
	return isPerformanceControlSubject(subject) ? `${INSPECTION_SUBJECT_NAMES[subject]} · ${words}` : words
}

// lines as a list, or none if empty
function toListText(lines: string[]): string {
	return lines.length ? lines.join("\n") : NONE
}
