// the read tools over a snapshot's files held in memory: listFolder, readFile with a line range, and searchText, a
// literal substring search with a result limit. each looks a path up in the map of the snapshot's files, so no path that
// a model writes reaches a disk and nothing outside the snapshot can be named. the finding pass binds them, and answers
// a turn's tool calls with each result fenced
import type { Anthropic } from "@carlnotes/models/models"
import { z } from "zod"
import type { InspectionReadRange } from "./inspectionCheckpoint"

// the most entries a folder listing returns, lines a read returns, and characters a search result line keeps
const MAX_FOLDER_ENTRIES = 500
const MAX_READ_LINES = 1000
const MAX_SEARCH_LINE_CHARACTERS = 200

// the default and the most results a search returns
const DEFAULT_SEARCH_LIMIT = 50
const MAX_SEARCH_LIMIT = 200

type RecordRange = (range: InspectionReadRange) => void
// what a tool call returns: its text, and whether it is an error the model can correct
export type ToolOutcome = { text: string; isError: boolean }

// a tool: the definition the model is sent, and the function that runs a call of it
export type InspectionTool = {
	definition: Anthropic.Beta.BetaTool
	run: (input: unknown) => ToolOutcome
}

// each tool's input
const listFolderInput = z.strictObject({ path: z.string().describe('a folder path, or "" for the root folder') })
const readFileInput = z.strictObject({
	path: z.string().min(1).describe("a file path from listFolder or searchText"),
	startLine: z.number().int().positive().optional().describe("the first line to read, from 1"),
	endLine: z.number().int().positive().optional().describe(`the last line to read, at most ${MAX_READ_LINES} lines on`),
})
const searchTextInput = z.strictObject({
	text: z.string().min(1).max(200).describe("the literal text to find, matched with its case"),
	pathPrefix: z.string().optional().describe("search only the files whose path starts with this"),
	limit: z.number().int().positive().max(MAX_SEARCH_LIMIT).optional().describe("the most results to return"),
})

/**
 * Returns the three read tools over the snapshot's files.
 */
export function createSnapshotReadTools(
	snapshotFiles: Map<string, string>,
	recordRange?: RecordRange,
): InspectionTool[] {
	return [
		toInspectionTool({
			name: "listFolder",
			description: "Lists a folder's files and folders with their sizes in bytes.",
			inputSchema: listFolderInput,
			run: ({ path }) => listFolder(snapshotFiles, path),
		}),
		toInspectionTool({
			name: "readFile",
			description: `Returns a file's numbered lines, at most ${MAX_READ_LINES} a call. Ask for a range to read on.`,
			inputSchema: readFileInput,
			run: (input) => readFile(snapshotFiles, input, recordRange),
		}),
		toInspectionTool({
			name: "searchText",
			description: "Finds a literal text in the files and returns each line that holds it, with its path and number.",
			inputSchema: searchTextInput,
			run: (input) => searchText(snapshotFiles, input),
		}),
	]
}

/**
 * Returns a tool from its name, its description, its input schema, and the function that runs a parsed input. An input
 * that breaks the schema returns the schema's issues as an error the model can correct.
 */
export function toInspectionTool<ToolInput>({
	name,
	description,
	inputSchema,
	run,
}: {
	name: string
	description: string
	inputSchema: z.ZodType<ToolInput>
	run: (input: ToolInput) => ToolOutcome
}): InspectionTool {
	// the input schema as JSON Schema
	const inputJsonSchema = toJsonSchema(inputSchema) as Anthropic.Beta.BetaTool.InputSchema
	const definition = { name, description, input_schema: inputJsonSchema }

	// a call whose input breaks the schema is refused with the reasons
	return {
		definition,
		run: (input) => {
			const parsedInput = inputSchema.safeParse(input)
			if (!parsedInput.success) {
				const issues = parsedInput.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				return { text: issues.join("\n"), isError: true }
			}
			return run(parsedInput.data)
		},
	}
}

/**
 * Returns the user message that answers every tool call of a turn, each result fenced with the task after it. A tool
 * that the loop does not bind is an error the model can correct.
 */
export function runToolUses(
	toolUses: Anthropic.Beta.BetaToolUseBlock[],
	tools: InspectionTool[],
	fenceToolResult: (text: string) => string,
	measurements?: { name: string; resultBytes: number }[],
): Anthropic.Beta.BetaMessageParam {
	const toolResults = toolUses.map((toolUse): Anthropic.Beta.BetaToolResultBlockParam => {
		// the bound tool's outcome, or the error that names the unbound one
		const tool = tools.find((boundTool) => boundTool.definition.name === toolUse.name)
		const outcome = tool?.run(toolUse.input) ?? { text: `No tool is named ${toolUse.name}.`, isError: true }
		const result = {
			type: "tool_result" as const,
			tool_use_id: toolUse.id,
			content: fenceToolResult(outcome.text),
			is_error: outcome.isError,
		}
		measurements?.push({
			name: tool?.definition.name ?? "unknown",
			resultBytes: Buffer.byteLength(JSON.stringify(result)),
		})
		return result
	})
	return { role: "user", content: toolResults }
}

/**
 * Returns a zod schema as JSON Schema without the draft it names, as a tool's input or a call's output format takes it.
 */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
	const { $schema: _draft, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>
	return jsonSchema
}

/**
 * Returns a path as the snapshot's map keys it: no leading "./" or "/", and no trailing "/".
 */
export function toSnapshotPath(path: string): string {
	return path
		.trim()
		.replace(/^\.?\/+/, "")
		.replace(/\/+$/, "")
}

// a folder's files and folders, folders first, each folder with its file count and bytes and each file with its bytes
function listFolder(snapshotFiles: Map<string, string>, path: string): ToolOutcome {
	// the folder's prefix, where "" and "." are the root
	const folderPath = toSnapshotPath(path) === "." ? "" : toSnapshotPath(path)
	const prefix = folderPath ? `${folderPath}/` : ""
	const folders = new Map<string, { fileCount: number; bytes: number }>()
	const files: string[] = []

	// sort each file under the prefix into a file of the folder or a file of a folder in it
	for (const [filePath, text] of snapshotFiles) {
		if (!filePath.startsWith(prefix)) {
			continue
		}

		// a file of the folder itself
		const [name = "", ...rest] = filePath.slice(prefix.length).split("/")
		const bytes = Buffer.byteLength(text)
		if (rest.length === 0) {
			files.push(`${name} (${bytes} bytes)`)
			continue
		}

		// a folder's totals
		const folder = folders.get(name) ?? { fileCount: 0, bytes: 0 }
		folders.set(name, { fileCount: folder.fileCount + 1, bytes: folder.bytes + bytes })
	}

	// a folder the snapshot does not hold is an error
	const folderLines = [...folders].map(
		([name, { fileCount, bytes }]) => `${name}/ (${fileCount} files, ${bytes} bytes)`,
	)
	const entries = [...folderLines.toSorted(), ...files.toSorted()]
	if (entries.length === 0) {
		return { text: `The snapshot holds no folder at ${path}.`, isError: true }
	}
	return { text: toLimitedLines(entries, MAX_FOLDER_ENTRIES, "entries"), isError: false }
}

// a file's numbered lines in the range asked for, or from its first line
function readFile(
	snapshotFiles: Map<string, string>,
	{ path, startLine = 1, endLine }: z.infer<typeof readFileInput>,
	recordRange?: RecordRange,
): ToolOutcome {
	// a file the snapshot does not hold, or a range past its end, is an error
	const fileText = snapshotFiles.get(toSnapshotPath(path))
	if (fileText === undefined) {
		return { text: `The snapshot holds no file at ${path}.`, isError: true }
	}
	const lines = fileText.split("\n")
	if (startLine > lines.length) {
		return { text: `${path} has ${lines.length} lines, so line ${startLine} is past its end.`, isError: true }
	}

	// the range, at most the read's limit of lines, each line with its number
	const lastLine = Math.min(endLine ?? lines.length, startLine + MAX_READ_LINES - 1, lines.length)
	recordRange?.({ path: toSnapshotPath(path), start: startLine, end: lastLine })
	const numberedLines = lines.slice(startLine - 1, lastLine).map((line, i) => `${startLine + i}\t${line}`)
	const header = `${path}, lines ${startLine} to ${lastLine} of ${lines.length}`
	return { text: [header, ...numberedLines].join("\n"), isError: false }
}

// each line that holds the text, with its path and number, in path order up to the limit
function searchText(
	snapshotFiles: Map<string, string>,
	{ text, pathPrefix = "", limit = DEFAULT_SEARCH_LIMIT }: z.infer<typeof searchTextInput>,
): ToolOutcome {
	// every matching line of the files under the prefix
	const prefix = toSnapshotPath(pathPrefix)
	const matches: string[] = []
	let matchCount = 0
	for (const filePath of [...snapshotFiles.keys()].toSorted()) {
		const fileText = snapshotFiles.get(filePath) ?? ""
		if (!filePath.startsWith(prefix) || !fileText.includes(text)) {
			continue
		}

		// each line of the file that holds the text
		for (const [i, line] of fileText.split("\n").entries()) {
			if (line.includes(text)) {
				// count every match, and keep the ones up to the limit
				matchCount++
				if (matchCount > limit) {
					continue
				}
				matches.push(`${filePath}:${i + 1}: ${line.trim().slice(0, MAX_SEARCH_LINE_CHARACTERS)}`)
			}
		}
	}

	// no match is a result, not an error
	if (matches.length === 0) {
		return { text: `No line holds ${JSON.stringify(text)}.`, isError: false }
	}
	return { text: toLimitedLines(matches, limit, "matches", matchCount), isError: false }
}

// the first lines up to the limit, and a last line that says how many more there are
function toLimitedLines(lines: string[], limit: number, noun: string, totalCount = lines.length): string {
	const shownLines = lines.slice(0, limit)
	const hiddenCount = totalCount - shownLines.length
	return [...shownLines, ...(hiddenCount > 0 ? [`and ${hiddenCount} more ${noun}`] : [])].join("\n")
}
