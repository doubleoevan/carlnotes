// the sentence that tells a model what a placeholder stands for
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { hasServerPlaceholder } from "./serverPlaceholders"

/**
 * Loads the explanation of the placeholders if one of the texts that a model reads holds a placeholder, and returns an
 * empty text if none does.
 */
export async function loadServerPlaceholderExplanation(modelTexts: Iterable<string>): Promise<string> {
	for (const modelText of modelTexts) {
		if (hasServerPlaceholder(modelText)) {
			return loadPromptFragment("inspection-server-placeholders")
		}
	}
	return ""
}
