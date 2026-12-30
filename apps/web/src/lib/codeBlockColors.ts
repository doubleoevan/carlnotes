import { toCodeBlockColorLanguage, toColoredCodeLines } from "@carlnotes/core/lib/codeBlockColors"

/**
 * Colors each code block inside a container in its language or a guessed one, line by line. A block's text stays the
 * same, so nothing moves, and a block already colored is left alone.
 */
export function colorCodeBlocks(container: HTMLElement): void {
	for (const codeBlock of container.querySelectorAll<HTMLElement>("codeblock")) {
		// a block colored before keeps its markup
		if (codeBlock.dataset.colored !== undefined) {
			continue
		}

		// each child is one line, and Plain text, a language off the list, or code no guess fits keeps its plain text
		const lineElements = [...codeBlock.children]
		const code = lineElements.map((element) => element.textContent ?? "").join("\n")
		const language = toCodeBlockColorLanguage(code, codeBlock.dataset.language ?? null)
		if (!language) {
			continue
		}

		// the whole block is highlighted at once, so a comment or a string over lines colors right. a blank line keeps
		// the markup that gives it its height
		const coloredLines = toColoredCodeLines(code, language)
		lineElements.forEach((element, i) => {
			if (element.textContent) {
				element.innerHTML = coloredLines[i] ?? ""
			}
		})

		// a colored block is marked, so a later pass leaves it alone
		codeBlock.dataset.colored = ""
	}
}
