// what a paired read's finder read: each tool call with its subject and the file lines each readFile result returned,
// summed with each subject's attempts and tokens, so a run reports how much of its selection it covered
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import type { Anthropic } from "@carlnotes/models/models"
import type { InspectionCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"

// a finder tool call: the subject it read for, the tool, the path it named, and the lines a readFile result returned
export type FinderToolCall = { subject: string; name: string; path: string | null; lines: number[] }

// one subject's share of a read
type SubjectCoverage = {
	subject: string
	// its calls by tool, as recorded and as its attempts measured them
	recordedCalls: Record<string, number>
	measuredCalls: Record<string, number>
	// the files and distinct lines it read
	files: number
	lines: number
	// its attempts, tokens, tool bytes, and cost
	attempts: number
	tokens: { input: number; cacheRead: number; cacheWrite: number; output: number }
	toolBytes: number
	costDollars: number
}

// what a read covered of its selection, the selected files it never opened, and each subject's share
type ReadCoverage = {
	selected: { files: number; lines: number }
	read: { files: number; lines: number; wholeFiles: number }
	unopened: string[]
	subjects: SubjectCoverage[]
}

/**
 * Returns the store with each answered finder tool call added to the list it returns. The calls are read from the pass
 * that each step saves, so the finder runs as it does in production. A step that starts the next subject saves an
 * empty session, so its calls are missing from the list, and the summary counts them from the attempts.
 */
export function recordFinderToolCalls(
	recordedCheckpointStore: InspectionCheckpointStore,
	readSubjects: readonly string[],
): { checkpointStore: InspectionCheckpointStore; toolCalls: FinderToolCall[] } {
	// the recorded calls and the ids of the calls already recorded
	const toolCalls: FinderToolCall[] = []
	const recordedIds = new Set<string>()
	const checkpointStore: InspectionCheckpointStore = {
		read: () => recordedCheckpointStore.read(),
		write: async (inspectionCheckpoint, chargedDollars) => {
			// the pass's own conversation and the open ones of the files that are judged side by side
			const { messages: passMessages, openFileJudgments = {}, subjectIndex } = inspectionCheckpoint.pass
			const messages = [
				passMessages,
				...Object.values(openFileJudgments).map((openFileJudgment) => openFileJudgment.messages),
			].flat()
			// each answered call that is not yet recorded, with the lines of a readFile result
			const resultTexts = new Map(messages.flatMap(toToolResultTexts))
			for (const toolUse of messages.flatMap(toToolUses)) {
				const resultText = resultTexts.get(toolUse.id)
				if (recordedIds.has(toolUse.id) || resultText === undefined) {
					continue
				}
				// name the subject, the path, and the lines that the result returned
				recordedIds.add(toolUse.id)
				const { path } = toolUse.input as { path?: unknown }
				toolCalls.push({
					subject: readSubjects[subjectIndex ?? 0] ?? "none",
					name: toolUse.name,
					path: typeof path === "string" ? path.replace(/^\.\//, "") : null,
					lines: toolUse.name === "readFile" ? toReadLines(resultText) : [],
				})
			}
			await recordedCheckpointStore.write(inspectionCheckpoint, chargedDollars)
		},
	}
	return { checkpointStore, toolCalls }
}

/**
 * Returns what a read covered: its selected files and lines, the files and distinct lines its finder read, the files
 * it never opened, and each subject's tool calls, files, lines, attempts, tokens, tool bytes and cost.
 */
export function toReadCoverage(
	selectedFiles: Map<string, string>,
	toolCalls: FinderToolCall[],
	modelAttempts: InspectionModelAttempt[],
): ReadCoverage {
	// the distinct lines read in each file, each selected file's line count, and the finder's attempts by subject
	const linesByPath = toLinesByPath(toolCalls)
	const lineCounts = new Map([...selectedFiles].map(([filePath, text]) => [filePath, text.split("\n").length]))
	const finderAttempts = modelAttempts.filter((modelAttempt) => modelAttempt.role === "finder")
	const readSubjects = [...new Set([...toolCalls.map((call) => call.subject), ...finderAttempts.map(toAttemptSubject)])]

	// the read's totals, the files it never opened, and each subject's own share
	return {
		selected: { files: selectedFiles.size, lines: sumValues([...lineCounts.values()]) },
		read: {
			files: linesByPath.size,
			lines: sumValues([...linesByPath.values()].map((fileReadLines) => fileReadLines.size)),
			wholeFiles: [...linesByPath].filter(
				([filePath, fileReadLines]) => fileReadLines.size === lineCounts.get(filePath),
			).length,
		},
		unopened: [...selectedFiles.keys()].filter((filePath) => !linesByPath.has(filePath)),
		subjects: readSubjects.map((readSubject) =>
			toSubjectCoverage(
				readSubject,
				toolCalls.filter((toolCall) => toolCall.subject === readSubject),
				finderAttempts.filter((modelAttempt) => toAttemptSubject(modelAttempt) === readSubject),
			),
		),
	}
}

// one subject's calls by tool beside the calls its attempts measured, its files and lines, tokens, tool bytes and cost
function toSubjectCoverage(
	readSubject: string,
	subjectToolCalls: FinderToolCall[],
	modelAttempts: InspectionModelAttempt[],
): SubjectCoverage {
	// the subject's distinct lines in each file, and a sum of one token count over its attempts
	const linesByPath = toLinesByPath(subjectToolCalls)
	const sumTokens = (toTokenCount: (tokens: NonNullable<InspectionModelAttempt["tokens"]>) => number | null): number =>
		sumValues(modelAttempts.map((modelAttempt) => (modelAttempt.tokens ? (toTokenCount(modelAttempt.tokens) ?? 0) : 0)))
	const measuredTools = modelAttempts.flatMap((modelAttempt) => modelAttempt.tools)
	return {
		subject: readSubject,
		recordedCalls: toCountsByName(subjectToolCalls.map((toolCall) => toolCall.name)),
		measuredCalls: toCountsByName(measuredTools.map((measuredTool) => measuredTool.name)),
		files: linesByPath.size,
		lines: sumValues([...linesByPath.values()].map((fileReadLines) => fileReadLines.size)),
		attempts: modelAttempts.length,
		tokens: {
			input: sumTokens((tokenCounts) => tokenCounts.input),
			cacheRead: sumTokens((tokenCounts) => tokenCounts.cacheRead),
			cacheWrite: sumTokens((tokenCounts) => tokenCounts.cacheWrite),
			output: sumTokens((tokenCounts) => tokenCounts.output),
		},
		toolBytes: sumValues(measuredTools.map((measuredTool) => measuredTool.resultBytes)),
		costDollars: sumValues(modelAttempts.map((modelAttempt) => modelAttempt.costDollars ?? 0)),
	}
}

// the tool calls of an assistant message
function toToolUses(betaMessage: Anthropic.Beta.BetaMessageParam): Anthropic.Beta.BetaToolUseBlockParam[] {
	if (betaMessage.role !== "assistant" || typeof betaMessage.content === "string") {
		return []
	}
	return betaMessage.content.filter((contentBlock) => contentBlock.type === "tool_use")
}

// each tool result's text in a user message, keyed by the id of the call it returns
function toToolResultTexts(betaMessage: Anthropic.Beta.BetaMessageParam): [string, string][] {
	if (betaMessage.role !== "user" || typeof betaMessage.content === "string") {
		return []
	}
	return betaMessage.content.flatMap((contentBlock) =>
		contentBlock.type === "tool_result" && typeof contentBlock.content === "string"
			? [[contentBlock.tool_use_id, contentBlock.content]]
			: [],
	)
}

// the line numbers that a readFile result's numbered lines start with
function toReadLines(resultText: string): number[] {
	return resultText.split("\n").flatMap((resultLine) => {
		const lineNumber = /^(\d+)\t/.exec(resultLine)?.[1]
		return lineNumber ? [Number(lineNumber)] : []
	})
}

// the distinct lines that the calls read in each file
function toLinesByPath(toolCalls: FinderToolCall[]): Map<string, Set<number>> {
	const linesByPath = new Map<string, Set<number>>()
	for (const { path, lines } of toolCalls) {
		// merge the call's lines into its file's lines
		if (path && lines.length) {
			linesByPath.set(path, new Set([...(linesByPath.get(path) ?? []), ...lines]))
		}
	}
	return linesByPath
}

// how many times each name appears
function toCountsByName(toolNames: string[]): Record<string, number> {
	const toolNameGroups = Object.groupBy(toolNames, (name) => name)
	return Object.fromEntries(Object.entries(toolNameGroups).map(([toolName, list]) => [toolName, list?.length ?? 0]))
}

// the subject that an attempt read for, or "none" for an attempt outside a subject
function toAttemptSubject(modelAttempt: InspectionModelAttempt): string {
	return modelAttempt.subject ?? "none"
}

// the sum of the values
function sumValues(values: number[]): number {
	return values.reduce((runningTotal, value) => runningTotal + value, 0)
}
