// name a folder, a line, a command or a list of them inside a sentence of a Fix Prompt

// how many items a list names
const MAX_LISTED_ITEMS = 5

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

type ListLabelOptions = { maxItems?: number; maxLength?: number }

/**
 * Names the first items of a list and how many more there are. The first item always stands there.
 */
export function toListLabel(
	itemLabels: string[],
	{ maxItems = MAX_LISTED_ITEMS, maxLength = Number.POSITIVE_INFINITY }: ListLabelOptions = {},
): string {
	let listLength = 0
	const listedLabels = itemLabels.slice(0, maxItems).filter((itemLabel, itemIndex) => {
		listLength += itemLabel.length
		return itemIndex === 0 || listLength <= maxLength
	})

	// count the items that have no room
	const otherItemCount = itemLabels.length - listedLabels.length
	if (otherItemCount > 0) {
		return `${listedLabels.join(", ")} and ${otherItemCount} more`
	}
	const lastLabel = listedLabels.pop()
	return listedLabels.length ? `${listedLabels.join(", ")} and ${lastLabel}` : `${lastLabel}`
}
