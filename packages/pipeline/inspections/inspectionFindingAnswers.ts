// Performance, Code Quality and Security share a checkpointed pass over the selected snapshot.
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { Anthropic } from "@carlnotes/models/models"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionCitations } from "./inspectionCitations"
import { type InspectionDecision, verificationRejection } from "./inspectionDecisions"
import { toFindingReportSchema } from "./inspectionFindingReports"
import { type RiskPlace, riskPlace } from "./readInspectionArchitecture"
import { type InspectionTool, toInspectionTool } from "./snapshotReadTools"
import type { FailedRule } from "./verificationRules"
import {
	type VerifiedInspectionFinding,
	type VerifyInspectionFindingOptions,
	verifyInspectionFinding,
} from "./verifyInspectionFinding"

const finalMessage = z.object({ riskPlaces: z.array(riskPlace).optional(), rejections: z.unknown().optional() })

// what the verifier reads, what takes a verified finding and the session's subjects. absent subjects mean every subject
type ReportToolOptions = Omit<VerifyInspectionFindingOptions, "report"> & {
	addInspectionFinding: (inspectionFinding: VerifiedInspectionFinding) => void
	onDecision?: (decision: InspectionDecision) => void
	onShortNamingGroup?: (required: number) => void
	permittedSubjects?: readonly InspectionSubject[]
	citations?: InspectionCitations
}
// a recorded report, or a refused one with the text for the reviewer and the rule it failed
type ReportOutcome = { text: string; isError: false } | { text: string; isError: true; failedRule: FailedRule }
type ReportTool = Pick<InspectionTool, "definition"> & { run: (report: unknown) => ReportOutcome }

export function toAnsweredPass({
	pass: findingPass,
	message: assistantMessage,
	isLastStep,
	answerToolUses,
	onRejection,
}: {
	pass: InspectionFindingPassCheckpoint
	onRejection?: (rejection: unknown) => void
	message: Anthropic.Beta.BetaMessage
	isLastStep: boolean
	answerToolUses: (toolUses: Anthropic.Beta.BetaToolUseBlock[]) => Anthropic.Beta.BetaMessageParam
}): InspectionFindingPassCheckpoint {
	// End the session on a refusal.
	const toolUses = assistantMessage.content.filter((contentBlock) => contentBlock.type === "tool_use")
	if (assistantMessage.stop_reason === "refusal") {
		return { ...findingPass, ending: { status: "refused", riskPlaces: [] } }
	}

	// Retry from the last complete exchange after truncation.
	if (assistantMessage.stop_reason === "max_tokens") {
		const completeMessages = findingPass.messages.slice(0, -1)
		if (isLastStep) {
			return { ...findingPass, messages: completeMessages, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}

		// Restart in a fresh context after a second truncation.
		if (findingPass.isRetryingTruncatedTurn) {
			return { ...findingPass, messages: completeMessages, ending: { status: "partial", riskPlaces: [] } }
		}
		return { ...findingPass, isRetryingTruncatedTurn: true, messages: completeMessages }
	}

	// Answer tool calls while the session still has time.
	findingPass = { ...findingPass, isRetryingTruncatedTurn: false }
	if (toolUses.length && !isLastStep) {
		return { ...findingPass, messages: [...findingPass.messages, answerToolUses(toolUses)] }
	}

	// Continue a paused response or collect its final risk places.
	if (assistantMessage.stop_reason === "pause_turn" || assistantMessage.stop_reason === "compaction") {
		return findingPass
	}
	return {
		...findingPass,
		ending: {
			status: isLastStep ? "stoppedAtBudget" : "finished",
			riskPlaces: toRiskPlaces(assistantMessage, isLastStep ? undefined : onRejection),
		},
	}
}

// Return a correction when the verifier rejects a report.
export function toReportTool({
	inspectionKind,
	snapshotFiles,
	mapFilesByPath,
	sourceCandidates,
	addInspectionFinding,
	onDecision,
	onShortNamingGroup,
	permittedSubjects,
	citations,
}: ReportToolOptions): ReportTool {
	// the verifier checks the schema too, so it names the field that a report gets wrong
	function verifyReport(findingReport: unknown): ReportOutcome {
		const findingVerification = verifyInspectionFinding({
			inspectionKind,
			report: findingReport,
			snapshotFiles,
			mapFilesByPath,
			sourceCandidates,
		})
		if (findingVerification.status === "refused") {
			// distinguish a verified shortfall from a malformed submission
			if (findingVerification.requiredNamingSites) {
				onShortNamingGroup?.(findingVerification.requiredNamingSites)
			}
			return { text: findingVerification.reason, isError: true, failedRule: findingVerification.failedRule }
		}
		// Reject a finding for a subject outside this session.
		if (permittedSubjects && !permittedSubjects.includes(findingVerification.inspectionFinding.subject)) {
			const text = "Choose a finding type owned by the current subject."
			return { text, isError: true, failedRule: "wrongSubject" }
		}
		// save location corrections with verification rejections
		for (const correction of findingVerification.corrections ?? []) {
			onDecision?.(correction)
		}
		addInspectionFinding(findingVerification.inspectionFinding)
		return { text: "Recorded.", isError: false }
	}
	const { definition } = toInspectionTool({
		name: "reportInspectionFinding",
		description: "Records one finding. Code checks it against the snapshot and returns why it was refused, if it was.",
		inputSchema: toFindingReportSchema(inspectionKind),
		run: verifyReport,
	})
	// record schema, location, subject and evidence errors
	return {
		definition,
		run(input): ReportOutcome {
			// count only naming examples the reader has already seen
			const namingSites = citations?.namingSites(input)
			const visibleSites = namingSites?.filter((site) => citations?.isSiteVisible(site))
			const reportOutcome: ReportOutcome =
				namingSites && visibleSites?.length !== namingSites.length
					? {
							text: "Read the complete cited lines before reporting a naming issue.",
							isError: true,
							failedRule: "unseenCitation",
						}
					: verifyReport(input)
			// keep visible sites with a rejected naming report
			if (reportOutcome.isError) {
				const rejectionDecision = verificationRejection(input, reportOutcome.text)
				if (visibleSites?.length) {
					rejectionDecision.citedSites = visibleSites.map(({ path: filePath, line }) => ({ filePath, line }))
				}
				onDecision?.(rejectionDecision)
			}
			return reportOutcome
		},
	}
}

function toRiskPlaces(
	assistantMessage: Anthropic.Beta.BetaMessage,
	onRejection?: (rejection: unknown) => void,
): RiskPlace[] {
	// Isolate the JSON object from surrounding prose.
	const answerText = assistantMessage.content
		.flatMap((contentBlock) => (contentBlock.type === "text" ? [contentBlock.text] : []))
		.join("")
	const answerJson = answerText.slice(answerText.indexOf("{"), answerText.lastIndexOf("}") + 1)

	// parse the answer separately from any surrounding prose
	try {
		const { riskPlaces, rejections } = finalMessage.parse(JSON.parse(answerJson))
		// check each rejection separately from the risk places
		if (Array.isArray(rejections)) {
			for (const rejection of rejections) {
				onRejection?.(rejection)
			}
		}
		return riskPlaces ?? []
	} catch (error) {
		// keep malformed replies and their source text out of telemetry
		reportErrorName(error, "inspection", { read: "finalMessage" })
		return []
	}
}
