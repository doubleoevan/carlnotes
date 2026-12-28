// Fix Prompts: the formats code builds from an Inspection Finding's stored fields, the model lines and an admin's save
// of one, the read's response, and the export of every issue the issues list shows

import { z } from "zod"
import { type InspectionKind, inspectionKinds } from "./enums"
import { inspectionFindingsQuery, inspectionFixEfforts } from "./inspectionFindings"
import { INSPECTION_KINDS, type InspectionKindConstants } from "./inspections"
import { securityProofFields } from "./securityProof"
import { displayEnum } from "./tolerantReads"

// the formats code builds from one finding, the first being the default
export const fixPromptFormats = ["agentPrompt", "githubIssue"] as const
export type FixPromptFormat = (typeof fixPromptFormats)[number]
export const fixPromptFormatDisplay = displayEnum(fixPromptFormats)

// a Fix Prompt case's name, as an inspection kind's constants name it
export type FixPromptCaseName = keyof InspectionKindConstants["fixPromptCases"]

/**
 * Whether an inspection kind defines a Fix Prompt case of that name.
 */
function isFixPromptCaseName(inspectionKind: InspectionKind, caseName: string): caseName is FixPromptCaseName {
	return Object.hasOwn(INSPECTION_KINDS[inspectionKind].fixPromptCases, caseName)
}

// the most characters of a model line's label and of its note
const MAX_MODEL_LINE_LABEL_CHARS = 80
const MAX_MODEL_LINE_NOTE_CHARS = 200

// one model line, a row of fix_prompt_model_recommendations as written: the coding agent, the model, the effort, and
// a note or null
const fixPromptModelLine = z.object({
	codingAgent: z.string(),
	modelName: z.string(),
	modelEffortName: z.string(),
	note: z.string().nullable(),
})
export type FixPromptModelLine = z.infer<typeof fixPromptModelLine>

// The MCP result explains the recommendation in its heading. Both views use the same column labels.
export const FIX_PROMPT_MODEL_TABLE_COPY = {
	heading: "Recommended model and reasoning effort",
	codingAgentLabel: "Coding agent",
	modelLabel: "Model",
	effortLabel: "Reasoning effort",
} as const

/**
 * Returns a model line's model cell: the model, with its note in parentheses if it has one, such as "Opus 5.5 (without
 * Fable access)".
 */
export function toFixPromptModelText({ modelName, note }: Pick<FixPromptModelLine, "modelName" | "note">): string {
	return note ? `${modelName} (${note})` : modelName
}

/**
 * Returns the model lines as the model table lists them: alphabetically by coding agent, then by model, then by effort.
 * It sorts a copy because the mobile app's JavaScript engine has no `toSorted`.
 */
export function toAlphabeticalFixPromptModelLines(modelLines: FixPromptModelLine[]): FixPromptModelLine[] {
	return [...modelLines].sort(
		(first, second) =>
			compareModelLineText(first.codingAgent, second.codingAgent) ||
			compareModelLineText(first.modelName, second.modelName) ||
			compareModelLineText(first.modelEffortName, second.modelEffortName),
	)
}

// two model line texts in alphabetical order, whatever their case
function compareModelLineText(first: string, second: string): number {
	return first.localeCompare(second, "en", { sensitivity: "base" })
}

/**
 * Returns the model table as text lines: the heading over a Markdown table with one row per model line,
 * alphabetically, or no line if there is no model line.
 */
export function toFixPromptModelTableLines(modelLines: FixPromptModelLine[]): string[] {
	if (modelLines.length === 0) {
		return []
	}
	// the heading and the column labels, then a row per model line
	const { heading, codingAgentLabel, modelLabel, effortLabel } = FIX_PROMPT_MODEL_TABLE_COPY
	const modelRows = toAlphabeticalFixPromptModelLines(modelLines).map(
		(modelLine) => `| ${modelLine.codingAgent} | ${toFixPromptModelText(modelLine)} | ${modelLine.modelEffortName} |`,
	)
	return [heading, `| ${codingAgentLabel} | ${modelLabel} | ${effortLabel} |`, "| --- | --- | --- |", ...modelRows]
}

// an admin console row of the recommendations: the model line with its id, kind, case, fix effort, and position, and
// when it was saved and by whom. the username is null once the saver's account closed
export const fixPromptModelRecommendationRow = fixPromptModelLine.extend({
	id: z.string(),
	inspectionKind: z.string(),
	caseName: z.string(),
	fixEffort: z.enum(inspectionFixEfforts),
	position: z.number().int(),
	updatedAt: z.string(),
	updatedByUsername: z.string().nullable(),
})
export type FixPromptModelRecommendationRow = z.infer<typeof fixPromptModelRecommendationRow>

// a model line's label: trimmed and never empty
const modelLineLabel = z.string().trim().min(1).max(MAX_MODEL_LINE_LABEL_CHARS)

// an admin's add or save of a recommendation. the kind must be known, the case one the kind defines, the fix effort one
// of the three, and the position a whole number of 0 or more. an empty note is stored as none
export const fixPromptModelRecommendationPayload = z
	.object({
		inspectionKind: z.enum(inspectionKinds),
		caseName: z.string(),
		fixEffort: z.enum(inspectionFixEfforts),
		position: z.number().int().min(0),
		codingAgent: modelLineLabel,
		modelName: modelLineLabel,
		modelEffortName: modelLineLabel,
		note: z
			.string()
			.trim()
			.max(MAX_MODEL_LINE_NOTE_CHARS)
			.nullable()
			.transform((note) => note || null),
	})
	.refine(({ inspectionKind, caseName }) => isFixPromptCaseName(inspectionKind, caseName), {
		message: "the inspection kind defines no such case",
		path: ["caseName"],
	})
	// a Security row suggests Claude Code on Claude Opus alone
	.refine(
		({ inspectionKind, codingAgent, modelName }) =>
			inspectionKind !== "security" || (/^claude code$/i.test(codingAgent) && /\bopus\b/i.test(modelName)),
		{ message: "Security rows suggest Claude Code on Claude Opus", path: ["modelName"] },
	)
export type FixPromptModelRecommendationPayload = z.infer<typeof fixPromptModelRecommendationPayload>

// a Fix Prompt as the read returns it: the commit where its finding was last seen with the first line of that commit's
// message, null if GitHub did not return it, each format's text, and the model lines read now
export const fixPromptResponse = z.object({
	...securityProofFields,
	commitSha: z.string(),
	commitSubject: z.string().nullable(),
	formats: z.array(
		z.object({
			format: fixPromptFormatDisplay,
			text: z.string(),
			rule: z.string().optional(),
			sweep: z.string().optional(),
		}),
	),
	modelLines: z.array(fixPromptModelLine),
})
export type FixPrompt = z.infer<typeof fixPromptResponse>

// A single issue can have more than one verified Tech Stack action.
const packageChangeActionId = z
	.string()
	.regex(/^[a-f0-9]{64}$/)
	.optional()
// Older clients can still select an action by its original query key.
export const fixPromptQuery = z.object({ packageChangeActionId, upgradeActionId: packageChangeActionId })

// the Fix Prompt export's query: the statuses to export, comma separated, every status if none, the subject of a report
// card's row, the report card's order by severity in place of the list's, and whether it holds only the findings the
// latest Inspection read, which are the ones the report card counts
export const fixPromptExportQuery = inspectionFindingsQuery
	.pick({ statuses: true, subject: true, isInspected: true })
	.extend({
		order: z.enum(["severity"]).optional(),
		packageNameSearch: z.string().max(200).optional(),
		packageChangeFilters: z.string().max(250).optional(),
		upgradeSearch: z.string().max(200).optional(),
		upgradeFilters: z.string().max(250).optional(),
	})

// the Fix Prompt export as the read returns it: how many fix groups it holds, the one agent prompt that works through
// them, and the model lines read now
export const fixPromptExportResponse = z.object({
	issueCount: z.number().int().min(0),
	text: z.string(),
	modelLines: z.array(fixPromptModelLine),
})
export type FixPromptExport = z.infer<typeof fixPromptExportResponse>

/**
 * Returns a Fix Prompt's commit line: its commit at 7 characters, where its finding was last seen.
 */
export function toFixPromptCommitLine(commitSha: string): string {
	return `based on ${commitSha.slice(0, 7)}, the commit where this issue was last seen`
}
