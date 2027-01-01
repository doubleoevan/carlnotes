// the instructions that judge a lead, and what they add to the lead's identity. a changed instruction gives every lead
// another identity, so each one needs a new verdict
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionFindingType } from "@carlnotes/contracts/inspectionKinds"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { COMPONENT_PATH_PATTERN, listSnapshotFindingTypes } from "./componentFiles"
import { evidenceDigest } from "./inspectionFileNotes"
import { inspectionVerdictRules } from "./inspectionFindingPrompts"
import { toFindingReportSchema } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"
import { toJsonSchema } from "./snapshotReadTools"

type LoadLeadJudgmentInstructionsOptions = {
	inspectionKind: InspectionKind
	files: ReadonlyMap<string, InspectionRepositoryMapFile>
	// each file's text as a judge can see it
	modelFiles: ReadonlyMap<string, string>
	// the model that judges, and the digest of the route that reads the files
	decisionModel: InspectionModel
	fileRoute: string | undefined
}

export type LeadJudgmentInstructions = {
	judgmentRules: {
		system: string
		growthRule: string
		retryRule: string
		sessionRule: string
		authenticationRule?: string
	}
	leadIdentity: {
		// the digest of everything above
		policy: string
		// the types that the shared instructions explain, and the rule for a lead of any other type
		explainedFindingTypes: readonly InspectionFindingType[]
		pageFindingRule: string
	}
}

/**
 * Loads the instructions for the leads of one Inspection kind.
 */
export async function loadLeadJudgmentInstructions({
	inspectionKind,
	files,
	modelFiles,
	decisionModel,
	fileRoute,
}: LoadLeadJudgmentInstructionsOptions): Promise<LeadJudgmentInstructions> {
	// load the verdict rules that apply to this kind and to these files
	const hasComponents = files.keys().some((path) => COMPONENT_PATH_PATTERN.test(path))
	const hasSwift = files.keys().some((path) => path.endsWith(".swift"))
	const [{ template }, explanation, verdictRules, growthRule, retryRule, sessionRule, pageFindingRule] =
		await Promise.all([
			fetchPromptTemplate("analyze-inspection-leads"),
			loadServerPlaceholderExplanation(modelFiles.values()),
			inspectionVerdictRules(inspectionKind, hasComponents, hasSwift),
			loadPromptFragment("inspection-collection-growth"),
			loadPromptFragment("inspection-incomplete-verdict"),
			loadPromptFragment("inspection-lead-session"),
			loadPromptFragment("inspection-page-findings"),
		])
	const authenticationRule =
		inspectionKind === "security" ? await loadPromptFragment("inspection-authentication-evidence") : undefined

	// write the instructions that every request starts with
	const reportSchema = JSON.stringify(toJsonSchema(toFindingReportSchema(inspectionKind)))
	const system = [explanation, writePrompt(template, {}, { ...verdictRules, reportSchema })]
		.filter(Boolean)
		.join("\n\n")
	const policy = evidenceDigest([
		system,
		...(authenticationRule ? [authenticationRule] : []),
		growthRule,
		retryRule,
		sessionRule,
		decisionModel,
		fileRoute,
	])
	const explainedFindingTypes = listSnapshotFindingTypes(inspectionKind, hasComponents, hasSwift)
	return {
		judgmentRules: { system, growthRule, retryRule, sessionRule, authenticationRule },
		leadIdentity: { policy, explainedFindingTypes, pageFindingRule },
	}
}
