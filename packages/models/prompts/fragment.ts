// a prompt fragment, written with any trusted variables of its own
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { fetchPromptTemplate, type PromptName } from "./fetch"
import { writePrompt } from "./write"

/**
 * Returns a prompt fragment written with its own trusted variables, ready for a parent prompt's trusted variables.
 */
export async function loadPromptFragment(
	fragmentName: PromptName,
	trustedVariables: Record<string, string> = {},
): Promise<string> {
	const { template } = await fetchPromptTemplate(fragmentName)
	return writePrompt(template, {}, trustedVariables)
}

/**
 * Returns the Security conduct rule for a Security inspection, which keeps a secret value and an exploit out of its
 * findings, titles and field notes. Every other inspection kind gets an empty block without a fetch.
 */
export async function loadSecurityConductBlock(inspectionKind: InspectionKind): Promise<string> {
	return inspectionKind === "security" ? loadPromptFragment("inspection-security-conduct") : ""
}

/**
 * Loads the control checks shared by the Performance finder, recheck and confirmation.
 */
export async function loadPerformanceControlsBlock(inspectionKind: InspectionKind): Promise<string> {
	return inspectionKind === "performance" ? loadPromptFragment("inspection-performance-controls") : ""
}
