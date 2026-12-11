// a prompt fragment that has no variables of its own
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { fetchPromptTemplate, type PromptName } from "./fetch"
import { writePrompt } from "./write"

/**
 * Returns a prompt fragment with no variables, written and ready for a parent prompt's trusted variables.
 */
export async function loadPromptFragment(fragmentName: PromptName): Promise<string> {
	const { template } = await fetchPromptTemplate(fragmentName)
	return writePrompt(template, {})
}

/**
 * Returns the Security conduct rule for a Security inspection, which keeps a secret value and an exploit out of its
 * findings, titles and field notes. Every other inspection kind gets an empty block without a fetch.
 */
export async function loadSecurityConductBlock(inspectionKind: InspectionKind): Promise<string> {
	return inspectionKind === "security" ? loadPromptFragment("inspection-security-conduct") : ""
}
