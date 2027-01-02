// a text as a markdown file, for the share sheet and for a download

// the text and the name that the file gets
type MarkdownFileOptions = { markdownText: string; fileName: string }

/**
 * Returns a markdown file with the given text and name.
 */
export function toMarkdownFile({ markdownText, fileName }: MarkdownFileOptions): File {
	return new File([markdownText], fileName, { type: "text/markdown;charset=utf-8" })
}

/**
 * Downloads a markdown file with the given text and name, through a link that the browser opens once.
 */
export function downloadMarkdownFile({ markdownText, fileName }: MarkdownFileOptions): void {
	const objectUrl = URL.createObjectURL(toMarkdownFile({ markdownText, fileName }))
	const anchorElement = document.createElement("a")
	anchorElement.href = objectUrl
	anchorElement.download = fileName
	anchorElement.click()
	URL.revokeObjectURL(objectUrl)
}
