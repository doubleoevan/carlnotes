// the Fix Prompt export: many findings as one agent prompt, with the steps once, the findings that share a fix as one
// fix group in file order, and the status table last with a row for each fix group

import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { FixPromptShape } from "@carlnotes/contracts/inspections"
import {
	type AssembleFixPromptOptions,
	proofSteps,
	SHAPE_STEPS,
	toAgentPromptFieldList,
	toFixPromptFieldText,
	toFixPromptParts,
	toPerformanceMeasurement,
	toSecretRotationLine,
	toStepList,
	UNTRUSTED_DATA_PARAGRAPH,
} from "./assembleFixPrompt"

// the line that asks for the status table the export ends with
export const STATUS_TABLE_LINE =
	"Finish with one table of every issue, its status (Fixed, No longer holds, or Blocked with the reason), its " +
	"before and after numbers, and the tests run."

// the measureFirst, testFirst, and quality shapes, whose export merges the findings that share a fix and orders the
// fix groups by file. Tech Stack's actions each change one package at a call site they may share, so they stay apart in
// the order requested
const SHARED_FIX_SHAPES = new Set<FixPromptShape>(["measureFirst", "testFirst", "quality"])

// a function name that two fixes can share: a lowercase camelCase or snake_case name of two or more words, such as
// deleteStoredObjects or build_stock_report
const FUNCTION_NAME_PATTERN = /\b[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*|_[a-z0-9]+)+\b/g

// one finding of an export, with its fix sketch or null
type ExportedInspectionFinding = Pick<AssembleFixPromptOptions, "finding" | "fixSketch" | "fixGuidance">

// the export's findings in their order, each with its fix sketch or null, the shape of their kind's steps, and whether
// several of them share one Inspection Finding, as a Tech Stack finding's actions do
export type AssembleFixPromptExportOptions = {
	hasSharedInspectionFindings?: boolean
	findings: ExportedInspectionFinding[]
	shape: FixPromptShape
}

/**
 * Returns one agent prompt that works through every finding given: the untrusted data paragraph, the steps once with
 * the task list and the rule that a stop goes on to the next fix group, then each fix group under its numbered heading,
 * and the status table last with a row for each fix group. A measureFirst, testFirst, or quality shape merges the
 * findings that share a fix into one fix group and orders the fix groups by file. Tech Stack keeps the order given.
 */
export function assembleFixPromptExport({
	findings,
	shape,
	hasSharedInspectionFindings,
}: AssembleFixPromptExportOptions): string {
	// the fix groups, the findings that share a fix merged in file order, or one for each finding in the order given
	const fixGroups = toFixGroups({ findings, shape })

	// how many fix groups, their order, the task list, and each one's steps, which the prompt calls issues or actions
	const taskNoun = hasSharedInspectionFindings ? "action" : "issue"
	const headingNoun = hasSharedInspectionFindings ? "Action" : "Issue"
	const fixCountText = fixGroups.length === 1 ? `the ${taskNoun}` : `the ${fixGroups.length} ${taskNoun}s`
	const hasProof = shape === "testFirst" && findings.some(({ finding }) => finding.expectedBehavior && finding.testForm)
	const steps = hasProof
		? proofSteps(
				SHAPE_STEPS[shape],
				findings.some(({ finding }) => !finding.expectedBehavior || !finding.testForm),
			)
		: SHAPE_STEPS[shape]
	const opening = [
		`Fix ${fixCountText} below that an inspection found, one at a time, in the order given. Keep a task list of ${fixCountText}, and work each one to the end in this one run. Take these steps for each ${taskNoun}, and if a step says to stop, go on to the next ${taskNoun}:`,
		toStepList(steps),
	].join("\n")

	// each fix group under its numbered heading, which names its first finding in place of the fields' Issue line, then
	// each finding's fields, a secrets finding's rotation, and its quoted sketch
	const fixSections = fixGroups.map((fixGroupFindings, index) => {
		const findingSections = fixGroupFindings.map(({ finding, fixGuidance, fixSketch }, findingIndex) => {
			const parts = toFixPromptParts({ finding, fixGuidance, fixSketch, shape })
			const secretRotationLine = toSecretRotationLine(finding.findingType)
			return [
				toAgentPromptFieldList({ ...parts, title: findingIndex === 0 ? null : parts.title }),
				...(secretRotationLine ? [secretRotationLine] : []),
				...(parts.sketchBlock ? [parts.sketchBlock] : []),
			].join("\n\n")
		})

		// the heading, the line that says a fix group of several findings takes one fix, and each AI guardrails or
		// Worker reliability finding type's measurement once
		const firstFindingTitle = fixGroupFindings[0]?.finding.title
		const heading = `## ${headingNoun} ${index + 1}${firstFindingTitle ? `: ${toFixPromptFieldText(firstFindingTitle)}` : ""}`
		const sharedFixLines =
			fixGroupFindings.length > 1
				? [`These ${fixGroupFindings.length} locations share one fix. Make it once, and check every location.`]
				: []
		const measurementLines = new Set(
			fixGroupFindings.flatMap(({ finding }) => toPerformanceMeasurement(finding.findingType) ?? []),
		)
		return [heading, ...sharedFixLines, ...measurementLines, ...findingSections].join("\n\n")
	})

	// the status table, with a blank row for each fix group that the coding agent fills in
	const statusTable = [
		STATUS_TABLE_LINE,
		"",
		`| ${headingNoun} | Status | Before | After | Tests run |`,
		"| --- | --- | --- | --- | --- |",
		...fixGroups.map((_, index) => `| ${index + 1} | | | | |`),
	].join("\n")

	// the paragraph, the opening, the fix groups, and the status table last
	return [UNTRUSTED_DATA_PARAGRAPH, opening, ...fixSections, statusTable].join("\n\n")
}

/**
 * Returns how many fix groups an export of these findings lists: a measureFirst, testFirst, or quality shape counts the
 * findings that share a fix once, and Tech Stack counts each Inspection Finding once, however many of its actions the
 * export lists.
 */
export function countFixGroups({
	findings,
	shape,
}: {
	findings: (ExportedInspectionFinding & { finding: { id: string } })[]
	shape: FixPromptShape
}): number {
	return SHARED_FIX_SHAPES.has(shape)
		? toFixGroups({ findings, shape }).length
		: new Set(findings.map(({ finding }) => finding.id)).size
}

// the export's fix groups: the findings that share a fix merged in file order, or one for each finding in the order
// given
function toFixGroups({
	findings,
	shape,
}: Omit<AssembleFixPromptExportOptions, "hasSharedInspectionFindings">): ExportedInspectionFinding[][] {
	return SHARED_FIX_SHAPES.has(shape)
		? groupBySharedKey([...findings].sort(compareByLocation), toSharedFixKeys)
		: findings.map((exportedFinding) => [exportedFinding])
}

// two findings by file, then by first line
function compareByLocation(left: ExportedInspectionFinding, right: ExportedInspectionFinding): number {
	return left.finding.filePath.localeCompare(right.finding.filePath) || left.finding.startLine - right.finding.startLine
}

// the keys a finding shares a fix by: its fix's text, its file and function, unless it is the file's top-level code,
// and each function name that both its fix and its mechanism name
// ponytail: a shared name is a heuristic, and two fixes that both name one library function merge. the merged fix
// group keeps each finding's fields, so the agent still fixes each location. store the function a fix changes if it
// misleads
function toSharedFixKeys({ finding, fixGuidance }: ExportedInspectionFinding): string[] {
	// the fix's text with its spaces collapsed, and the file and function
	const fixText = fixGuidance?.trim() || finding.fix
	const fixTextKey = `fix:${fixText.trim().replace(/\s+/g, " ")}`
	const locationKeys =
		finding.symbolName === MODULE_SYMBOL_NAME ? [] : [`code:${finding.filePath}:${finding.symbolName}`]

	// each function name in both the fix and the mechanism, unless either calls it as a library member, as .findMany
	const mechanismFunctionNames = new Set(finding.mechanism.match(FUNCTION_NAME_PATTERN))
	const sharedFunctionNames = [...new Set(fixText.match(FUNCTION_NAME_PATTERN))].filter(
		(functionName) =>
			mechanismFunctionNames.has(functionName) && !`${finding.mechanism} ${fixText}`.includes(`.${functionName}`),
	)
	return [fixTextKey, ...locationKeys, ...sharedFunctionNames.map((functionName) => `function:${functionName}`)]
}

// the items in groups that share a key, each group in the items' order and the groups in the order of their first item
function groupBySharedKey<Item>(items: Item[], toKeys: (item: Item) => string[]): Item[][] {
	// each item points to an item of its group, and its group's first item points to itself
	const groupLinks = items.map((_, i) => i)
	const toGroupRoot = (i: number): number => {
		const linkedIndex = groupLinks[i] ?? i
		return linkedIndex === i ? i : toGroupRoot(linkedIndex)
	}

	// the first item that brought each key
	const firstIndexByKey = new Map<string, number>()

	// an item whose key an earlier item brought joins that item's group, and a new key remembers its first item
	items.forEach((item, i) => {
		for (const key of toKeys(item)) {
			const firstIndex = firstIndexByKey.get(key)
			if (firstIndex !== undefined) {
				groupLinks[toGroupRoot(i)] = toGroupRoot(firstIndex)
			}

			// the item a later item with the key links to
			firstIndexByKey.set(key, firstIndex ?? i)
		}
	})

	// the groups, each started by its first item
	const groups = new Map<number, Item[]>()
	items.forEach((item, i) => {
		const groupRoot = toGroupRoot(i)
		groups.set(groupRoot, [...(groups.get(groupRoot) ?? []), item])
	})
	return [...groups.values()]
}
