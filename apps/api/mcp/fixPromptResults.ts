// read_fix_prompt's call: the read the web's Fix Prompt popup makes, which code assembles from the finding's stored
// fields and which writes and charges nothing. the Fix Prompt is fenced with its backticks kept
import {
	type FixPrompt,
	type FixPromptFormat,
	toFixPromptCommitLine,
	toFixPromptModelTableLines,
} from "@carlnotes/contracts/fixPrompts"
import { fenceRepositoryText } from "@carlnotes/models/prompts/write"
import type { CallToolResult } from "@modelcontextprotocol/server"
import { type FixPromptReadOptions, readFixPrompt } from "../inspection/fixPromptRead"
import { REPOSITORY_TEXT_NOTICE } from "./results"
import { toStatusResult } from "./toolShapes"

// what a missing finding, and a finding on a Topic the caller may not read, says
export const MISSING_INSPECTION_FINDING_TEXT = "No readable inspection finding has that id."

// what a member of no team the Topic belongs to is told
const FORBIDDEN_TEXT = "Only this topic's owner and the members of its team may read its fix prompts."

// a read_fix_prompt call: the read and the format
type ReadFixPromptCall = { readOptions: FixPromptReadOptions; format: FixPromptFormat }

/**
 * Returns a finding's Fix Prompt in the asked format, fenced, with the model table. It writes and charges nothing.
 */
export async function callReadFixPrompt({ readOptions, format }: ReadFixPromptCall): Promise<CallToolResult> {
	// a missing finding, and a gate the caller fails
	const readResult = await readFixPrompt(readOptions)
	if (readResult.outcome !== "returned") {
		const text = readResult.outcome === "notFound" ? MISSING_INSPECTION_FINDING_TEXT : FORBIDDEN_TEXT
		return { ...toStatusResult(text, { status: "refused", refusal: readResult.outcome }), isError: true }
	}

	// the asked format's text fenced with its backticks kept, then the model table
	const { commitSha, formats, modelLines } = readResult.fixPrompt
	const selectedFormat = formats.find((promptFormat) => promptFormat.format === format)
	const formatText = selectedFormat?.text ?? ""
	const fixPromptText = fenceRepositoryText(formatText, crypto.randomUUID())
	const commitLine = toFixPromptCommitLine(commitSha)
	const text = [
		`A fix prompt ${commitLine}. It costs nothing.`,
		`The ${format} format:`,
		fixPromptText,
		...toFixPromptModelTableLines(modelLines),
		REPOSITORY_TEXT_NOTICE,
	].join("\n")
	return toStatusResult(text, {
		status: "ready",
		...fencedProof(readResult.fixPrompt, (text) => fenceRepositoryText(text, crypto.randomUUID())),
		...(selectedFormat?.rule && selectedFormat.sweep
			? {
					rule: fenceRepositoryText(selectedFormat.rule, crypto.randomUUID()),
					sweep: fenceRepositoryText(selectedFormat.sweep, crypto.randomUUID()),
				}
			: {}),
		commitSha,
		commitLine,
		format,
		fixPromptText,
		modelLines,
		notice: REPOSITORY_TEXT_NOTICE,
	})
}

// Fence nested prose in structured results as well as the assembled prompt.
export function fencedProof(
	{ expectedBehavior, testForm, proofTest }: Pick<FixPrompt, "expectedBehavior" | "testForm" | "proofTest">,
	fence: (value: string) => string,
): Pick<FixPrompt, "expectedBehavior" | "testForm" | "proofTest"> {
	if (!expectedBehavior) {
		return {}
	}
	return {
		expectedBehavior: {
			sentence: fence(expectedBehavior.sentence),
			cases: expectedBehavior.cases.map((row) => ({
				...row,
				inputClass: fence(row.inputClass),
				expectedResult: fence(row.expectedResult),
			})),
		},
		testForm,
		...(proofTest ? { proofTest } : {}),
	}
}
