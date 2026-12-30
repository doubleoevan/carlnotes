import { DomUtils, parseDocument } from "htmlparser2"

type TopicPostBodyNode = ReturnType<typeof parseDocument>["children"][number]
type TopicPostBodySection =
	| { kind: "html"; start: number; html: string }
	| { kind: "code"; start: number; code: string; language: string | null }

/**
 * Separates standalone code blocks from the rich text the native reader can display intact.
 */
export function toNativeTopicPostBody(html: string): TopicPostBodySection[] {
	if (!html.includes("<codeblock")) {
		return [{ kind: "html", start: 0, html }]
	}

	// unwrap older documents before slicing so every section has balanced tags
	const bodyHtml = html.replace(/<\/?(?:html|body)\b[^>]*>/gi, "")
	const bodyDocument = parseDocument(bodyHtml, { withStartIndices: true, withEndIndices: true })
	const bodySections: TopicPostBodySection[] = []
	let start = 0

	// leave lists, quotes and their nested content together in the rich text reader
	for (const bodyNode of bodyDocument.children) {
		// Split only when both ends of the block can be sliced from the original HTML.
		if (
			bodyNode.type !== "tag" ||
			bodyNode.name !== "codeblock" ||
			bodyNode.startIndex === null ||
			bodyNode.endIndex === null
		) {
			continue
		}

		// preserve original links, image attributes and spacing between examples
		const htmlBeforeCode = bodyHtml.slice(start, bodyNode.startIndex)
		if (htmlBeforeCode.trim()) {
			bodySections.push({ kind: "html", start, html: htmlBeforeCode })
		}

		// read the stored language separately so a missing one still means Auto
		bodySections.push({
			kind: "code",
			start: bodyNode.startIndex,
			code: toCodeBlockText(bodyNode.children),
			language: bodyNode.attribs["data-language"] ?? null,
		})
		start = bodyNode.endIndex + 1
	}

	// keep the rest of the article after the last example
	const remainingHtml = bodyHtml.slice(start)
	if (remainingHtml.trim()) {
		bodySections.push({ kind: "html", start, html: remainingHtml })
	}
	return bodySections
}

// match the web reader's one paragraph per line, including empty paragraphs and literal markup
function toCodeBlockText(children: TopicPostBodyNode[]): string {
	const codeLines: string[] = []
	let inlineCode = ""
	for (const bodyNode of children) {
		// keep inline code from older editors, including explicit breaks
		if (bodyNode.type !== "tag" || bodyNode.name !== "p") {
			inlineCode += bodyNode.type === "tag" && bodyNode.name === "br" ? "\n" : DomUtils.textContent(bodyNode)
			continue
		}

		// ignore formatting whitespace between paragraphs
		if (inlineCode.trim()) {
			codeLines.push(inlineCode)
		}
		inlineCode = ""
		codeLines.push(DomUtils.textContent(bodyNode))
	}

	// retain the final run even in a whitespace-only block
	if (inlineCode.trim() || codeLines.length === 0) {
		codeLines.push(inlineCode)
	}
	return codeLines.join("\n")
}
