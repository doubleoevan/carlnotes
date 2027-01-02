// read_inspection_report_card, the inspection tool that reads a Health Code Inspection topic's report card: its score,
// its change, counts, and each subject's score and open issues by severity, with whether the caller may use Fix all.
// it calls the read the route calls, behind the same access check
import { INSPECTION_LOG_TITLE, INSPECTION_SUBJECT_NAMES } from "@carlnotes/contracts/inspections"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import { isAllowed } from "../authorization"
import {
	readInspectionCoverage,
	readInspectionReportCard,
	visibleReportCard,
} from "../inspection/inspectionReportCardRead"
import { loadVisibleTopic, toToolTopicId } from "./results"
import { type RegisterToolsOptions, toJsonResult, toPageResult, topicIdArgument, toTextResult } from "./toolShapes"

// what the tool says of a topic with no inspection, and of an inspection topic with no report card yet
export const NO_INSPECTION_REPORT_CARD_TEXT = "That topic has no inspection, so it has no report card."
export const NO_REPORT_CARD_YET_TEXT = "That topic has no report card yet. The first finished area sets the score."

/**
 * Registers read_inspection_report_card, which any caller who may read the Topic calls.
 */
export function registerReadInspectionReportCardTool({
	mcpServer,
	toolCaller,
	routeTopicId,
}: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_inspection_report_card",
		{
			title: "Read an inspection report card",
			description: `Read the report card of a CarlNotes Health Code Inspection topic: its score (null when no area finished, so show the issue count and coverage instead) as a percent from 0 to 100 with two decimals, scoreChange, the percentage points it rose or fell since the immediately preceding report when coverage and the score formula match, its open issues by severity, fixedCount, the issues it confirmed fixed, fixedWithProofTestCount for Security fixes whose proof test covers every case, dismissedCount, the issues dismissed, and each subject's score and open issues. List skillsUsed with the package, installed version, commit and Skill Topic link when present. Include unknownPackageVersions and incompleteSkillReview in coverage. Display ungradedSubjects in subject order. Show Incomplete for incomplete and Not inspected for noEvidence. Leave out the score, count, link and Fix action for these areas. A noEvidence reason means the selected files have no model call candidate for ${INSPECTION_SUBJECT_NAMES.aiCalls} or no worker, queue or release candidate for ${INSPECTION_SUBJECT_NAMES.capacityAndDeploys}. Show the partial score and coverageLabel with the coverage details. Coverage without a coverageLabel lists checks that are still due. Use area display names. See the topic's ${INSPECTION_LOG_TITLE} for inspection history. Use ${INSPECTION_SUBJECT_NAMES.aiCalls} and ${INSPECTION_SUBJECT_NAMES.capacityAndDeploys} for aiCalls and capacityAndDeploys. Health Code weighs verified open issues by severity and adjusts for the number of lines inspected. Reopened issues and issues in frequently used code count more. Each further issue of one type in one area counts less. canFixAll says whether the caller may export the issues as one fix prompt. Use it when the user asks Carl or CarlNotes for a repository's score, grade, or report card, or how healthy its code is.`,
			inputSchema: { topic_id: topicIdArgument },
			annotations: { title: "Read an inspection report card", readOnlyHint: true },
		},
		async ({ topic_id }) => {
			// the bound Topic or the argument
			const toolTopicId = toToolTopicId(routeTopicId, topic_id ?? null)
			if ("rejection" in toolTopicId) {
				return toTextResult(toolTopicId.rejection, true)
			}

			// a Topic the caller may not read reads as missing, and a Topic with no inspection has no report card
			const topic = await loadVisibleTopic(toolCaller, toolTopicId.topicId)
			if (!topic) {
				return toPageResult(null)
			}
			if (!isInspectionTopic(topic)) {
				return toTextResult(NO_INSPECTION_REPORT_CARD_TEXT)
			}

			// the latest report card, whether the caller passes the export's gate, and what the read left unchecked
			const [reportCard, canFixAll, inspectionCoverage] = await Promise.all([
				readInspectionReportCard(topic.id),
				toolCaller.kind === "user" ? isAllowed(toolCaller.userId, "fixPrompt:read", topic) : false,
				readInspectionCoverage(topic.id, 0),
			])
			if (!reportCard) {
				return toTextResult(NO_REPORT_CARD_YET_TEXT)
			}
			const coverage = inspectionCoverage?.coverage
			// Fence repository paths before serializing both MCP representations.
			const fence = toUntrustedFence()
			const lines = coverage?.lines.map(({ reason, item: coverageItem }) => ({
				reason,
				item: coverageItem ? fence(coverageItem) : undefined,
			}))
			return toJsonResult({
				reportCard: visibleReportCard(reportCard, toolCaller.kind === "user"),
				canFixAll,
				coverage: coverage && { ...coverage, lines },
			})
		},
	)
}
