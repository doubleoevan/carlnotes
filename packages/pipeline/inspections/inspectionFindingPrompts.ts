// each inspection kind's finding pass and the prompts it sends: the system prompt, the shared context, and each subject
// session's task with its record of reads

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { FINDING_TYPE_SUBJECTS, type InspectionSubject } from "@carlnotes/contracts/inspections"
import type { Anthropic } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate, type PromptName } from "@carlnotes/models/prompts/fetch"
import {
	loadPerformanceControlsBlock,
	loadPromptFragment,
	loadSecurityConductBlock,
} from "@carlnotes/models/prompts/fragment"
import { fenceRepositoryText, writePrompt } from "@carlnotes/models/prompts/write"
import { COMPONENT_PATH_PATTERN, listSnapshotFindingTypes } from "./componentFiles"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import type { InspectionFindingPassPrompts } from "./inspectionFindingTurn"
import { visibleQueueControls } from "./inspectionMapOperations"
import { type InspectionRepositoryMap, inspectionDirectory } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionFindingCandidate, MAX_PROMPT_CANDIDATES } from "./inspectionStaticChecks"
import {
	toInspectionSessionSubjectNames,
	toInspectionSessionSubjects,
	toUnreadInspectionScopePaths,
} from "./inspectionSubjectContinuation"
import { readQualityInspectionFindingCandidates } from "./qualityReader"
import { type InspectionContext, toInspectionContextText } from "./readInspectionContext"
import { readSecurityInspectionFindingCandidates } from "./securityReader"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"

// a kind's finding pass: its system prompt, its task line, its subject read, and the isolated reader of its candidates
export type InspectionFindingPass = {
	findingsPromptName: PromptName
	taskPromptName: PromptName
	subjectPromptName: PromptName
	readInspectionFindingCandidates?: (
		snapshotFiles: Map<string, string>,
		sourceRead: InspectionSourceRead,
		allLeads?: boolean,
	) => Promise<InspectionFindingCandidate[]>
}

// Performance's pass. the candidates of this pass are the source reader's own candidates
const PERFORMANCE_FINDING_PASS: InspectionFindingPass = {
	findingsPromptName: "inspection-performance-findings",
	taskPromptName: "inspection-performance-task",
	subjectPromptName: "read-inspection-subject",
}

// Quality's and Security's passes, which read their candidates in an isolated child process. each reader is called by
// its imported name, so a test's stub of the module's export reaches it
const FINDING_PASSES: Partial<Record<InspectionKind, InspectionFindingPass>> = {
	quality: {
		findingsPromptName: "inspection-quality-findings",
		taskPromptName: "inspection-quality-task",
		subjectPromptName: "read-quality-subject",
		readInspectionFindingCandidates: (snapshotFiles, sourceRead, allLeads) =>
			readQualityInspectionFindingCandidates(snapshotFiles, sourceRead, allLeads),
	},
	security: {
		findingsPromptName: "inspection-security-findings",
		taskPromptName: "inspection-security-task",
		subjectPromptName: "read-security-subject",
		readInspectionFindingCandidates: (snapshotFiles, sourceRead) =>
			readSecurityInspectionFindingCandidates(snapshotFiles, sourceRead),
	},
}

// what the shared prompts are written from: the kind, the snapshot, its context, the field notes, and the map
type InspectionFindingPassPromptsOptions = {
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	// every file that the pass may read, as a model reads it. any of them can hold a placeholder
	modelFiles: ReadonlyMap<string, string>
	context: InspectionContext
	modulePaths: string[] | null
	// the Topic's active field notes, the repository map if the pass reads by subject, and the pass's nonce
	fieldNotes?: string[]
	agentReadinessLayout?: string
	map?: InspectionRepositoryMap
	pass: InspectionFindingPassCheckpoint
}

// what a subject session's task is written from: the pass so far, its subjects, its scope, and the possible issues of
// each subject
type WriteInspectionSubjectTaskOptions = {
	pass: InspectionFindingPassCheckpoint
	isCombinedSubjectRead: boolean
	scopePaths: string[]
	inspectionFindingCandidatesBySubject?: ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>
	// the subject prompt and the rule for when the session ends
	subjectTemplate: string
	sessionEndRule: string
	inspectionSubjects: readonly InspectionSubject[]
}

// the most unread files and the most recent reads one subject task names
const SUBJECT_TASK_UNREAD_PATH_COUNT = 100
const SUBJECT_TASK_RECENT_READ_COUNT = 50

/**
 * Returns a kind's own finding pass, or Performance's.
 */
export function toFindingPass(inspectionKind: InspectionKind): InspectionFindingPass {
	return FINDING_PASSES[inspectionKind] ?? PERFORMANCE_FINDING_PASS
}

/**
 * Builds the system prompt, which explains the placeholders if a file holds one, then the context and the field notes
 * fenced under the pass's nonce with the cache breakpoint, the task line, and the compaction's instructions.
 */
export async function buildInspectionFindingPassPrompts({
	inspectionKind,
	snapshotFiles,
	modelFiles,
	context,
	modulePaths,
	fieldNotes = [],
	agentReadinessLayout,
	map,
	pass,
}: InspectionFindingPassPromptsOptions): Promise<InspectionFindingPassPrompts> {
	// the fragments, the system prompt, and the field notes block, empty for a Topic with none
	const [taskLine, compaction, { prompt: systemPrompt }, fieldNotesBlock, placeholderExplanation] = await Promise.all([
		loadPromptFragment(toFindingPass(inspectionKind).taskPromptName),
		loadPromptFragment("inspection-finding-pass-compaction"),
		buildInspectionFindingsPrompt(
			modulePaths,
			inspectionKind,
			// A small shared session omits the directory and injects no snapshot text.
			modelFiles.keys().some((path) => COMPONENT_PATH_PATTERN.test(path)) ||
				map?.files.some((file) => COMPONENT_PATH_PATTERN.test(file.path)) ||
				snapshotFiles.keys().some((path) => COMPONENT_PATH_PATTERN.test(path)),
			modelFiles.keys().some((path) => path.endsWith(".swift")) ||
				snapshotFiles.keys().some((path) => path.endsWith(".swift")) ||
				map?.files.some((file) => file.path.endsWith(".swift")),
		),
		writeInspectionFieldNotesBlock(fieldNotes, pass.nonce),
		loadServerPlaceholderExplanation(modelFiles.values()),
	])

	// the context with the field notes as its own block, which the breakpoint closes with the system prompt before it
	const contextBlocks = [
		inspectionKind === "quality"
			? fenceRepositoryText(JSON.stringify(readInspectionRulebook(snapshotFiles).slice(0, 20)), pass.nonce)
			: "",
		toInspectionContextText(context, pass.nonce),
		fieldNotesBlock,
		agentReadinessLayout ? fenceRepositoryText(agentReadinessLayout, pass.nonce) : "",
		map ? fenceRepositoryText(inspectionDirectory(map), pass.nonce) : "",
		taskLine,
	]
	const contextText = contextBlocks.filter(Boolean).join("\n\n")

	// explain the placeholders in the first block, because every subject session shares that block
	const system: Anthropic.Beta.BetaTextBlockParam[] = [
		{ type: "text", text: [systemPrompt, placeholderExplanation].filter(Boolean).join("\n\n") },
		{ type: "text", text: contextText, cache_control: { type: "ephemeral" } },
	]
	return { system, taskLine, compaction }
}

/**
 * Builds the finding pass's system prompt, with the module paths fenced below its instructions and the task last.
 */
export async function buildInspectionFindingsPrompt(
	modulePaths: string[] | null,
	inspectionKind: InspectionKind = "performance",
	hasComponents = false,
	hasSwift = false,
): Promise<BuiltPrompt> {
	const [{ template: promptTemplate, name: promptName, registryPrompt }, rules] = await Promise.all([
		fetchPromptTemplate(toFindingPass(inspectionKind).findingsPromptName),
		inspectionVerdictRules(inspectionKind, hasComponents, hasSwift),
	])

	// write it with the module paths fenced as data and the kind's checks named
	const prompt = writePrompt(promptTemplate, { modulePaths: modulePaths?.join("\n") || "none" }, rules)
	return { prompt, name: promptName, registryPrompt }
}

/**
 * Writes a subject session's first message: its subject, its unread possible issues, and its record of reads and
 * reports.
 */
export function writeInspectionSubjectTask({
	pass,
	isCombinedSubjectRead,
	scopePaths,
	inspectionFindingCandidatesBySubject,
	subjectTemplate,
	sessionEndRule,
	inspectionSubjects,
}: WriteInspectionSubjectTaskOptions): string {
	// the session's subjects, the files it has read, and the files in its scope it has not
	const sessionSubjects = toInspectionSessionSubjects({ pass, inspectionSubjects, isCombinedSubjectRead })
	const allowedPaths = new Set(scopePaths)
	const coveredPathSet = new Set(pass.coveredPaths)
	const unreadPaths = toUnreadInspectionScopePaths({
		pass,
		sessionSubjects,
		scopePaths,
		inspectionFindingCandidatesBySubject,
	})
	return writePrompt(
		subjectTemplate,
		{
			coverage: JSON.stringify({
				inspectionFindingCandidates: sessionSubjects.flatMap(
					(inspectionSubject) =>
						inspectionFindingCandidatesBySubject
							?.get(inspectionSubject)
							// Avoid reintroducing covered or unrelated evidence.
							?.filter(
								(inspectionFindingCandidate) =>
									allowedPaths.has(inspectionFindingCandidate.path) &&
									!coveredPathSet.has(inspectionFindingCandidate.path) &&
									(!("matchingFilePath" in inspectionFindingCandidate) ||
										!inspectionFindingCandidate.matchingFilePath ||
										allowedPaths.has(inspectionFindingCandidate.matchingFilePath)),
							)
							.slice(0, MAX_PROMPT_CANDIDATES)
							.map((inspectionFindingCandidate) => toScopeCandidate(inspectionFindingCandidate, allowedPaths)) ?? [],
				),
				partition: pass.partition ?? 0,
				previousLookups: pass.indexLookups ?? [],
				scopeFileCount: scopePaths.length,
				readFileCount: coveredPathSet.size,
				recentReadFiles: (pass.coveredPaths ?? []).slice(-SUBJECT_TASK_RECENT_READ_COUNT),
				unreadFileCount: unreadPaths.length,
				unreadFiles: unreadPaths.slice(0, SUBJECT_TASK_UNREAD_PATH_COUNT),
				reports: sessionSubjects.includes("structure")
					? pass.findings
							.filter((inspectionFinding) => allowedPaths.has(inspectionFinding.filePath))
							.map((inspectionFinding) => [
								inspectionFinding.filePath,
								inspectionFinding.symbolName,
								inspectionFinding.findingType,
								inspectionFinding.mechanism,
							])
					: pass.findings
							.filter(
								(inspectionFinding) =>
									allowedPaths.has(inspectionFinding.filePath) && sessionSubjects.includes(inspectionFinding.subject),
							)
							.map((inspectionFinding) => [inspectionFinding.filePath, inspectionFinding.symbolName]),
			}),
		},
		{ subject: toInspectionSessionSubjectNames(sessionSubjects), sessionEndRule },
	)
}

// the candidate with only the files in the session's scope. the route that reaches it and the query behind its call can
// be outside the scope
function toScopeCandidate(
	inspectionFindingCandidate: InspectionFindingCandidate,
	allowedPaths: ReadonlySet<string>,
): InspectionFindingCandidate {
	if (!("entry" in inspectionFindingCandidate)) {
		return inspectionFindingCandidate
	}
	const { queryPath, queryLine, controlSites, querySites, ...scopeCandidate } = inspectionFindingCandidate
	// Keep the same boundary for paths embedded in component observations.
	if (queryPath && !allowedPaths.has(queryPath) && scopeCandidate.checkObservation?.includes(queryPath)) {
		delete scopeCandidate.checkObservation
	}
	return {
		...scopeCandidate,
		entry: allowedPaths.has(scopeCandidate.entry) ? scopeCandidate.entry : scopeCandidate.path,
		...(querySites ? { querySites: querySites.filter((site) => allowedPaths.has(site.path)) } : {}),
		...(controlSites ? visibleQueueControls(controlSites, allowedPaths) : {}),
		...(queryPath && allowedPaths.has(queryPath) ? { queryPath, queryLine } : {}),
	}
}

// Use one set of evidence thresholds for subject sessions and shared file judgments.
export async function inspectionVerdictRules(inspectionKind: InspectionKind, hasComponents: boolean, hasSwift = false) {
	// the kind's system prompt and the fragments it splices
	const [
		inspectionHotPathBlock,
		securityConductBlock,
		performanceControlsBlock,
		performanceSeverityBlock,
		findingResponseBlock,
	] = await Promise.all([
		loadPromptFragment("inspection-hot-path"),
		loadSecurityConductBlock(inspectionKind),
		loadPerformanceControlsBlock(inspectionKind),
		inspectionKind === "performance" ? loadPromptFragment("inspection-performance-severity") : "",
		inspectionKind === "performance" || inspectionKind === "security"
			? loadPromptFragment("inspection-finding-response")
			: "",
	])

	// Support published templates that still take the individual rule variables.
	const variables = {
		inspectionHotPathBlock,
		securityConductBlock,
		performanceControlsBlock,
		performanceSeverityBlock,
		findingResponseBlock,
		componentFindingsBlock:
			inspectionKind === "performance"
				? [
						hasComponents ? `\n${await loadPromptFragment("inspection-component-findings")}` : "",
						hasSwift ? `\n${await loadPromptFragment("inspection-swift-findings")}` : "",
					].join("")
				: "",
		checks: listSnapshotFindingTypes(inspectionKind, hasComponents, hasSwift)
			.map((findingType) => `${findingType} (${FINDING_TYPE_SUBJECTS[findingType]})`)
			.join(", "),
	}
	// Select the same verdicts for the subject and file prompts.
	const fragment =
		inspectionKind === "security"
			? "inspection-security-verdicts"
			: inspectionKind === "quality"
				? "inspection-quality-verdicts"
				: "inspection-performance-verdicts"
	// Expand the fragment before inserting it into either parent.
	const verdictBlock = await loadPromptFragment(fragment, variables)
	return { ...variables, verdictBlock }
}
