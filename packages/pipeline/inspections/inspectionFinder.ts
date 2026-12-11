// Performance, Code Quality and Security share a checkpointed pass over the selected snapshot.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KINDS,
	INSPECTION_SUBJECT_NAMES,
	type InspectionSubject,
} from "@carlnotes/contracts/inspections"
import { inspectModelCost } from "@carlnotes/models/budget"
import { recordInspectionTools, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { type Anthropic, readInspectionModelPrices } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate, type PromptName } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment, loadSecurityConductBlock } from "@carlnotes/models/prompts/fragment"
import { fenceRepositoryText, toToolResultFence, writePrompt } from "@carlnotes/models/prompts/write"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import { toFindingReportSchema } from "./inspectionFindingReports"
import {
	addInspectionFindingTurnUsage,
	type InspectionFindingPassPrompts,
	sendInspectionFindingPassTurn,
} from "./inspectionFindingTurn"
import {
	buildInspectionMap,
	type InspectionRepositoryMap,
	inspectionDirectory,
	readModuleIndex,
} from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { type InspectionFindingCandidate, runPerformanceStaticChecks } from "./inspectionStaticChecks"
import { advanceInspectionSubject } from "./inspectionSubjectProgress"
import { readQualityInspectionFindingCandidates } from "./qualityReader"
import { type RiskPlace, riskPlace } from "./readInspectionArchitecture"
import { type InspectionContext, toInspectionContextText } from "./readInspectionContext"
import { readSecurityInspectionFindingCandidates } from "./securityReader"
import { createSnapshotReadTools, type InspectionTool, runToolUses, toInspectionTool } from "./snapshotReadTools"
import {
	toUniqueInspectionFindings,
	type VerifiedInspectionFinding,
	verifyInspectionFinding,
} from "./verifyInspectionFinding"

// the loop's final message: the risk places of a mechanism that reaches outside the module paths
const finalMessage = z.object({ riskPlaces: z.array(riskPlace).optional() })

// a kind's finding pass: its system prompt, its task line, its subject read, and the isolated reader of its candidates
type InspectionFindingPass = {
	findingsPromptName: PromptName
	taskPromptName: PromptName
	subjectPromptName: PromptName
	readInspectionFindingCandidates?: (snapshotFiles: Map<string, string>) => Promise<InspectionFindingCandidate[]>
}

// Performance's pass, which reads its candidates from the repository map in process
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
		readInspectionFindingCandidates: (snapshotFiles) => readQualityInspectionFindingCandidates(snapshotFiles),
	},
	security: {
		findingsPromptName: "inspection-security-findings",
		taskPromptName: "inspection-security-task",
		subjectPromptName: "read-security-subject",
		readInspectionFindingCandidates: (snapshotFiles) => readSecurityInspectionFindingCandidates(snapshotFiles),
	},
}

// what a finder reads, and the step it starts from
export type InspectionFinderOptions = {
	packageChangeRead?: import("./packageChangeFinder").PackageChangeRead
	readMode?: "full" | "incremental"
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	context: InspectionContext
	modulePaths: string[] | null
	litellmApiKey?: string
	// the Topic's active field notes, newest first, which the context ends with
	fieldNotes?: string[]
	// the pass so far, fresh or resumed, and the save after each step with the dollars that step cost
	pass: InspectionFindingPassCheckpoint
	savePass: (pass: InspectionFindingPassCheckpoint, stepDollars: number) => Promise<void>
	// the activity's cancellation, which stops the pass between steps and aborts a turn under way
	signal?: AbortSignal
}

/**
 * Runs the selected inspection kind’s finding pass from the step it is given until it ends, saving each step, and returns the ended pass
 * with its verified findings, one for each fingerprint, and the risk places of its final message.
 */
export async function runInspectionFindingPass(
	options: InspectionFinderOptions,
): Promise<InspectionFindingPassCheckpoint> {
	// the prompts, and the pass, which a fresh pass starts with the task line
	const { inspectionKind, snapshotFiles, litellmApiKey, savePass, signal } = options
	const map = options.pass.subjectIndex === undefined ? undefined : buildInspectionMap(snapshotFiles)
	const inspectionSubjects = INSPECTION_KINDS[inspectionKind].subjects
	const findingPass = toFindingPass(inspectionKind)
	let pass = options.pass

	// the model can read the snapshot directly even if the preliminary checks failed
	const inspectionFindingCandidatesBySubject = await collectInspectionFindingCandidates(
		findingPass,
		snapshotFiles,
		map,
	).catch((error) => {
		signal?.throwIfAborted()
		reportErrorName(error, "inspection", { read: "staticChecks" })
		pass = { ...pass, isStaticAnalysisIncomplete: true }
		return undefined
	})

	// prepare the shared instructions before the first subject
	const isCombinedSubjectRead = shouldCombineInspectionSubjects(options.readMode, map)
	const prompts = await buildInspectionFindingPassPrompts({ ...options, map })
	const { template: subjectTemplate } = await fetchPromptTemplate(findingPass.subjectPromptName)

	// the four tools, where a report adds a verified finding to the findings the next save keeps
	let reportedInspectionFindings = pass.findings
	const reportTool = toReportTool(inspectionKind, snapshotFiles, (inspectionFinding) => {
		reportedInspectionFindings = toUniqueInspectionFindings([...reportedInspectionFindings, inspectionFinding])
	})
	const tools = [...createSnapshotReadTools(snapshotFiles), reportTool]
	// A fresh session cannot refer back to evidence in a previous subject or partition.
	function startEvidenceWindow(): void {
		if (map) {
			tools.splice(1, 2, ...createEvidenceTools(snapshotFiles, map, () => pass.messages.length))
		}
	}
	startEvidenceWindow()

	// the map lookup, if the pass reads by subject
	if (map) {
		tools.push(
			toInspectionTool({
				name: "readMap",
				description:
					"Look up declarations and dependencies by exact file or directory prefix. Use ./ for top-level files. Continue with next within the same prefix.",
				inputSchema: z.strictObject({
					prefix: z.string().min(1).max(4096),
					start: z.number().int().nonnegative().optional(),
				}),
				run: ({ prefix, start = 0 }) => ({ text: readModuleIndex(map, prefix, start), isError: false }),
			}),
		)
	}
	const fenceToolResult = toToolResultFence(prompts.taskLine, pass.nonce)

	// one step at a time until the pass ends. the step at the Budget may call no tool
	while (!pass.ending) {
		signal?.throwIfAborted()
		const subject = pass.subjectIndex === undefined ? undefined : inspectionSubjects[pass.subjectIndex]
		if (!pass.messages.length) {
			startEvidenceWindow()
			const task = subject
				? subjectTask(
						pass,
						subject,
						isCombinedSubjectRead,
						inspectionFindingCandidatesBySubject,
						subjectTemplate,
						inspectionSubjects,
					)
				: prompts.taskLine
			pass = { ...pass, messages: [{ role: "user", content: task }] }
		}
		const isLastStep = pass.spentDollars >= pass.budgetDollars
		const role = options.readMode === "incremental" ? ("incrementalRead" as const) : ("fullRead" as const)
		const turn = {
			role,
			inspectionKind,
			litellmApiKey,
			prompts,
			tools,
			pass,
			isLastStep,
			signal,
			isCombinedSubjectRead,
		}
		const prices = await readInspectionModelPrices(inspectionKind, role)
		const step = pass.step + 1
		await withInspectionStep(
			"finder",
			async () => {
				// keep earlier findings when one subject exhausts its request retries
				const message = await sendInspectionFindingPassTurn(turn)
				if (!message) {
					pass = advanceInspectionSubject(
						{ ...pass, step, ending: { status: "partial", riskPlaces: [] } },
						null,
						0,
						isCombinedSubjectRead,
						inspectionSubjects,
					)
					await savePass(pass, 0)
					return
				}

				// count each received turn even if its answer is refused or truncated
				const stepDollars = inspectModelCost(message.usage, prices)
				pass = {
					...pass,
					step: pass.step + 1,
					spentDollars: pass.spentDollars + stepDollars,
					messages: [...pass.messages, { role: "assistant", content: message.content }],
					usage: addInspectionFindingTurnUsage(pass.usage, message),
				}

				// the turn's tool calls answered or its ending, saved with what the step cost
				const measurements: { name: string; resultBytes: number }[] = []
				const answerToolUses = (toolUses: Anthropic.Beta.BetaToolUseBlock[]): Anthropic.Beta.BetaMessageParam =>
					runToolUses(toolUses, tools, fenceToolResult, measurements)
				pass = {
					...toAnsweredPass({ pass, message, isLastStep, answerToolUses }),
					findings: reportedInspectionFindings,
				}
				pass = advanceInspectionSubject(
					pass,
					message,
					measurements.reduce((sum, result) => sum + result.resultBytes, 0),
					isCombinedSubjectRead,
					inspectionSubjects,
				)
				await recordInspectionTools(measurements)
				await savePass(pass, stepDollars)
			},
			step,
			isCombinedSubjectRead ? "incremental" : subject,
		)
	}
	return pass
}

// the most bytes an incremental read's files may hold for its subjects to share one session
const MAX_COMBINED_SUBJECT_READ_BYTES = 64 * 1024

// Small incremental reads share an evidence window across subjects. Full reads isolate each subject.
function shouldCombineInspectionSubjects(
	mode: InspectionFinderOptions["readMode"],
	map?: InspectionRepositoryMap,
): boolean {
	const mapBytes = map?.files.reduce((byteSum, mapFile) => byteSum + mapFile.bytes, 0) ?? 0
	return mode === "incremental" && !!map && mapBytes <= MAX_COMBINED_SUBJECT_READ_BYTES
}

function subjectTask(
	pass: InspectionFindingPassCheckpoint,
	subject: InspectionSubject,
	isCombinedSubjectRead: boolean,
	inspectionFindingCandidatesBySubject:
		| ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>
		| undefined,
	subjectTemplate: string,
	inspectionSubjects: readonly InspectionSubject[],
): string {
	const subjects = isCombinedSubjectRead ? inspectionSubjects : [subject]
	return writePrompt(
		subjectTemplate,
		{
			coverage: JSON.stringify({
				inspectionFindingCandidates: subjects.flatMap(
					(subject) =>
						inspectionFindingCandidatesBySubject
							?.get(subject)
							?.filter((inspectionFindingCandidate) => !pass.coveredPaths?.includes(inspectionFindingCandidate.path))
							.slice(0, 100) ?? [],
				),
				partition: pass.partition ?? 0,
				previousLookups: pass.indexLookups ?? [],
				files: pass.coveredPaths ?? [],
				reports: inspectionSubjects.includes("structure")
					? pass.findings.map((inspectionFinding) => [
							inspectionFinding.filePath,
							inspectionFinding.symbolName,
							inspectionFinding.findingType,
							inspectionFinding.mechanism,
						])
					: pass.findings
							.filter((inspectionFinding) => subjects.includes(inspectionFinding.subject))
							.map((inspectionFinding) => [inspectionFinding.filePath, inspectionFinding.symbolName]),
			}),
		},
		{ subject: subjects.map((subject) => INSPECTION_SUBJECT_NAMES[subject]).join(", ") },
	)
}
// the pass after a turn: a refusal ends it, a tool call before the last step is answered, a paused turn goes on, and
// any other message is the final one, which ends it with its risk places
function toAnsweredPass({
	pass,
	message,
	isLastStep,
	answerToolUses,
}: {
	pass: InspectionFindingPassCheckpoint
	message: Anthropic.Beta.BetaMessage
	isLastStep: boolean
	answerToolUses: (toolUses: Anthropic.Beta.BetaToolUseBlock[]) => Anthropic.Beta.BetaMessageParam
}): InspectionFindingPassCheckpoint {
	// a refusal ends the pass, and a tool call before the last step is answered
	const toolUses = message.content.filter((block) => block.type === "tool_use")
	if (message.stop_reason === "refusal") {
		return { ...pass, ending: { status: "refused", riskPlaces: [] } }
	}
	// A truncated turn can contain incomplete tool arguments or JSON. Retry from the last complete exchange.
	if (message.stop_reason === "max_tokens") {
		const completeMessages = pass.messages.slice(0, -1)
		if (isLastStep || pass.isRetryingTruncatedTurn) {
			return { ...pass, messages: completeMessages, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}
		return { ...pass, isRetryingTruncatedTurn: true, messages: completeMessages }
	}

	// a complete turn's tool calls are answered before the last step
	pass = { ...pass, isRetryingTruncatedTurn: false }
	if (toolUses.length && !isLastStep) {
		return { ...pass, messages: [...pass.messages, answerToolUses(toolUses)] }
	}

	// a paused turn goes on, and a final message ends the pass
	if (message.stop_reason === "pause_turn" || message.stop_reason === "compaction") {
		return pass
	}
	return { ...pass, ending: { status: isLastStep ? "stoppedAtBudget" : "finished", riskPlaces: toRiskPlaces(message) } }
}

// the system prompt, then the context and the field notes fenced under the pass's nonce with the cache breakpoint, the
// task line, and the compaction's instructions
async function buildInspectionFindingPassPrompts({
	inspectionKind,
	snapshotFiles,
	context,
	modulePaths,
	fieldNotes = [],
	map,
	pass,
}: Pick<
	InspectionFinderOptions,
	"inspectionKind" | "snapshotFiles" | "context" | "modulePaths" | "fieldNotes" | "pass"
> & {
	map?: InspectionRepositoryMap
}): Promise<InspectionFindingPassPrompts> {
	// the fragments, the system prompt, and the field notes block, empty for a Topic with none
	const [taskLine, compaction, { prompt: systemPrompt }, fieldNotesBlock] = await Promise.all([
		loadPromptFragment(toFindingPass(inspectionKind).taskPromptName),
		loadPromptFragment("inspection-finding-pass-compaction"),
		buildInspectionFindingsPrompt(modulePaths, inspectionKind),
		writeInspectionFieldNotesBlock(fieldNotes, pass.nonce),
	])

	// the context with the field notes as its own block, which the breakpoint closes with the system prompt before it
	const contextBlocks = [
		inspectionKind === "quality"
			? fenceRepositoryText(JSON.stringify(readInspectionRulebook(snapshotFiles).slice(0, 20)), pass.nonce)
			: "",
		toInspectionContextText(context, pass.nonce),
		fieldNotesBlock,
		map ? fenceRepositoryText(inspectionDirectory(map), pass.nonce) : "",
		taskLine,
	]
	const contextText = contextBlocks.filter(Boolean).join("\n\n")
	const system: Anthropic.Beta.BetaTextBlockParam[] = [
		{ type: "text", text: systemPrompt },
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
): Promise<BuiltPrompt> {
	const [{ template: promptTemplate, name: promptName, registryPrompt }, inspectionHotPathBlock, securityConductBlock] =
		await Promise.all([
			fetchPromptTemplate(toFindingPass(inspectionKind).findingsPromptName),
			loadPromptFragment("inspection-hot-path"),
			loadSecurityConductBlock(inspectionKind),
		])
	const prompt = writePrompt(
		promptTemplate,
		{ modulePaths: modulePaths?.join("\n") || "none" },
		{
			inspectionHotPathBlock,
			securityConductBlock,
			checks: INSPECTION_KINDS[inspectionKind].findingTypes
				.map((findingType) => `${findingType} (${FINDING_TYPE_SUBJECTS[findingType]})`)
				.join(", "),
		},
	)
	return { prompt, name: promptName, registryPrompt }
}

// the report tool: a verified report is added to the pass, and a refused one returns its reason to correct
function toReportTool(
	inspectionKind: InspectionKind,
	snapshotFiles: Map<string, string>,
	addInspectionFinding: (inspectionFinding: VerifiedInspectionFinding) => void,
): InspectionTool {
	return toInspectionTool({
		name: "reportInspectionFinding",
		description: "Records one finding. Code checks it against the snapshot and returns why it was refused, if it was.",
		inputSchema: toFindingReportSchema(inspectionKind),
		run: (report) => {
			const verification = verifyInspectionFinding({ inspectionKind, report, snapshotFiles })
			if (verification.status === "refused") {
				return { text: verification.reason, isError: true }
			}
			addInspectionFinding(verification.inspectionFinding)
			return { text: "Recorded.", isError: false }
		},
	})
}

// the risk places of the final message's JSON object. a message with none, or one that does not parse, names none
function toRiskPlaces(message: Anthropic.Beta.BetaMessage): RiskPlace[] {
	// the object between the text's first opening brace and its last closing one
	const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
	const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)

	// a final message that does not parse is reported by its error's name, because the message may quote its text
	try {
		return finalMessage.parse(JSON.parse(jsonText)).riskPlaces ?? []
	} catch (error) {
		reportErrorName(error, "inspection", { read: "finalMessage" })
		return []
	}
}

// a kind's own finding pass, or Performance's
function toFindingPass(inspectionKind: InspectionKind): InspectionFindingPass {
	return FINDING_PASSES[inspectionKind] ?? PERFORMANCE_FINDING_PASS
}

// Share the session loop while keeping each possible finding in its subject.
async function collectInspectionFindingCandidates(
	{ readInspectionFindingCandidates }: InspectionFindingPass,
	snapshotFiles: Map<string, string>,
	map?: InspectionRepositoryMap,
): Promise<ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]> | undefined> {
	return readInspectionFindingCandidates
		? Map.groupBy(
				await readInspectionFindingCandidates(snapshotFiles),
				(inspectionFindingCandidate) => inspectionFindingCandidate.subject,
			)
		: map
			? runPerformanceStaticChecks(snapshotFiles, map)
			: undefined
}
