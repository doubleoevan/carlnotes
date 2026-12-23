// name a folder, a line or a command inside a sentence of a Fix Prompt

/**
 * Returns a repository's text as a code span. A backtick in the text would end the span, so the span leaves it out.
 */
export function toCodeLabel(repositoryText: string): string {
	return `\`${repositoryText.replaceAll("`", "")}\``
}

/**
 * Returns the name of a folder, or of the repository root.
 */
export function toFolderLabel(folder: string): string {
	return folder === "." ? "the repository root" : toCodeLabel(folder)
}
