// the tools of a lead's session, and a record of what each call showed the judge. the next Inspection makes the same
// calls, and asks the lead again if one of them shows something else
import { createEvidenceTools } from "./inspectionEvidenceTools"
import { evidenceDigest } from "./inspectionFileNotes"
import type { AnalysisEvidence, RecordedToolCall } from "./inspectionLeads"
import { type InspectionRepositoryMap, limitInspectionMap } from "./inspectionRepositoryMap"
import { addInspectionMapTool } from "./inspectionSubjectSessions"
import { createSnapshotReadTools, type InspectionTool } from "./snapshotReadTools"

type LeadSessionToolsOptions = {
	// the files that the lead's subject may see
	visibleFiles: Map<string, string>
	repositoryMap: InspectionRepositoryMap
	// the session's current turn, and what records each range that the judge reads
	toTurn?: () => number
	recordRead?: Parameters<typeof createEvidenceTools>[4]
}

/**
 * Returns the tools that a judge reads and searches the visible files with.
 */
export function createLeadSessionTools({
	visibleFiles,
	repositoryMap,
	toTurn = () => 0,
	recordRead,
}: LeadSessionToolsOptions): InspectionTool[] {
	const visibleMap = limitInspectionMap(repositoryMap, visibleFiles)
	const tools = createSnapshotReadTools(visibleFiles)

	// read and search in pages
	tools.splice(1, 2, ...createEvidenceTools(visibleFiles, visibleMap, toTurn, undefined, recordRead))
	addInspectionMapTool(tools, visibleMap)
	return tools
}

type ToolCall = Omit<RecordedToolCall, "digest">
export type ToToolCallDigest = (toolCall: ToolCall) => string

/**
 * Returns a function that makes a tool call and returns a digest of what it shows. It makes equal calls only once.
 */
export function createToolCallDigest(
	toolsOptions: Pick<LeadSessionToolsOptions, "visibleFiles" | "repositoryMap">,
): ToToolCallDigest {
	const tools = createLeadSessionTools(toolsOptions)
	const digestsByToolCall = new Map<string, string>()

	// a refused call shows its message alone
	return ({ name, input }) =>
		digestsByToolCall.getOrInsertComputed(JSON.stringify([name, input]), () => {
			const toolOutcome = tools.find((tool) => tool.definition.name === name)?.run(input)
			const resultText = toolOutcome?.text ?? ""
			return evidenceDigest(toolOutcome?.isError ? resultText : toComparedResultText(name, resultText))
		})
}

// leave out what an edit elsewhere in a file moves: the sizes in a folder list, and the line numbers of a search or of
// the map. a file read keeps its line numbers, because its verdict depends on the whole file
function toComparedResultText(toolName: string, resultText: string): string {
	if (toolName === "listFolder") {
		return resultText.replaceAll(/ \((?:\d+ files, )?\d+ bytes\)$/gm, "")
	}
	if (toolName !== "searchText" && toolName !== "readMap") {
		return resultText
	}

	// empty each number of a row. a result without a row is a sentence
	const withoutNumber = (_key: string, value: unknown): unknown => (typeof value === "number" ? null : value)
	const rows = resultText.split("\n")
	return rows.map((row) => (row.startsWith("{") ? JSON.stringify(JSON.parse(row), withoutNumber) : row)).join("\n")
}

type RecordToolCallsOptions = {
	evidence: AnalysisEvidence
	toolCalls: ToolCall[]
	toToolCallDigest: ToToolCallDigest
}

/**
 * Adds each new tool call of a session to its evidence. A session that began without a list gets none, because its
 * earlier calls are unknown.
 */
export function recordToolCalls({
	evidence: { sessionToolCalls },
	toolCalls,
	toToolCallDigest,
}: RecordToolCallsOptions): void {
	if (!sessionToolCalls) {
		return
	}
	for (const { name, input } of toolCalls) {
		const isToolCallRecorded = sessionToolCalls.some(
			(recordedToolCall) => recordedToolCall.name === name && Bun.deepEquals(recordedToolCall.input, input),
		)
		if (!isToolCallRecorded) {
			sessionToolCalls.push({ name, input, digest: toToolCallDigest({ name, input }) })
		}
	}
}
