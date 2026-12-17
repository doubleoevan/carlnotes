// read_inspection_report_card, the inspection tool that reads a Health Code Inspection topic's report card: its score,
// its change, counts, and each subject's score and open issues by severity, with whether the caller may use Fix all.
// it calls the read the route calls, behind the same access check
import { INSPECTION_LOG_TITLE, INSPECTION_SUBJECT_NAMES } from "@carlnotes/contracts/inspections"
import { isAllowed } from "../authorization"
import { readInspectionReportCard } from "../inspection/inspectionReportCardRead"
import { loadVisibleTopic, toToolTopicId } from "./results"
import { type RegisterToolsOptions, toJsonResult, toPageResult, topicIdArgument, toTextResult } from "./toolShapes"

// what the tool says of a topic with no inspection, and of an inspection topic with no report card yet
export const NO_INSPECTION_REPORT_CARD_TEXT = "That topic has no inspection, so it has no report card."
export const NO_REPORT_CARD_YET_TEXT =
	"That topic has no report card yet. The first complete inspection sets the score."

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
			description: `Read the report card of a CarlNotes Health Code Inspection topic: its score as a percent from 0 to 100 with two decimals, scoreChange, the percentage points it rose or fell since the previous complete inspection, its open issues by severity, fixedCount, the issues it confirmed fixed, dismissedCount, the issues dismissed, and each subject's score and open issues. Display ungradedSubjects in subject order as Not inspected, with no score, count, link or Fix action. A noEvidence reason means the selected files have no model call candidate for ${INSPECTION_SUBJECT_NAMES.aiCalls} or no worker, queue or release candidate for ${INSPECTION_SUBJECT_NAMES.capacityAndDeploys}. A partial read keeps the last complete score. See the topic's ${INSPECTION_LOG_TITLE} for inspection history. Use ${INSPECTION_SUBJECT_NAMES.aiCalls} and ${INSPECTION_SUBJECT_NAMES.capacityAndDeploys} for aiCalls and capacityAndDeploys. Health Code weighs verified open issues by severity and adjusts for the number of lines inspected. Reopened issues and issues in frequently used code count more. canFixAll says whether the caller may export the issues as one fix prompt. Use it when the user asks Carl or CarlNotes for a repository's score, grade, or report card, or how healthy its code is.`,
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
			if (!topic.inspectionKind) {
				return toTextResult(NO_INSPECTION_REPORT_CARD_TEXT)
			}

			// the latest report card, and whether the caller passes the export's gate
			const [reportCard, canFixAll] = await Promise.all([
				readInspectionReportCard(topic.id),
				toolCaller.kind === "user" ? isAllowed(toolCaller.userId, "fixPrompt:read", topic) : false,
			])
			return reportCard ? toJsonResult({ reportCard, canFixAll }) : toTextResult(NO_REPORT_CARD_YET_TEXT)
		},
	)
}
