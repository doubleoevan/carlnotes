// convert the HTML of a web page or an upload to text in the form of Markdown
// anybody can write the HTML, so the time to read it grows only with its length
import { toDecodedHtmlEntities } from "@carlnotes/contracts/text"

// a tag and its place in the page. a comment, a script and a style are one tag each, because their text can look like
// tags
type HtmlTag = { tagName: string; isEndTag: boolean; startIndex: number; endIndex: number }

// the elements that are open at one place of a page, the outermost first, and how many open elements have each name
type OpenElements = {
	elementNames: string[]
	countByElementName: Map<string, number>
	// how many elements are open down to the omitted element, or 0 outside an omitted element
	omittedDepth: number
}

// the elements that a browser shows on lines of their own
const LINE_ELEMENT_NAMES = new Set(
	(
		"address article aside blockquote dd details div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li " +
		"main nav ol p pre section summary table tr ul"
	).split(" "),
)

// the elements that have no end tag
const ELEMENTS_WITHOUT_END = new Set("area base br col embed hr img input link meta source track wbr".split(" "))

/**
 * Converts HTML to text in the form of Markdown, with its headings and lists marked. Leaves out comments, scripts,
 * styles and the elements that the caller names.
 */
export function htmlToMarkdown(documentHtml: string, omittedElementNames: string[] = []): string {
	const textParts: string[] = []
	let textStartIndex = 0
	let hasLineText = false

	const openElements: OpenElements = { elementNames: [], countByElementName: new Map(), omittedDepth: 0 }
	for (const htmlTag of readHtmlTags(documentHtml)) {
		// keep the text in front of the tag
		if (openElements.omittedDepth === 0) {
			const shownText = documentHtml.slice(textStartIndex, htmlTag.startIndex)
			textParts.push(shownText)
			hasLineText = hasTextOnLastLine({ addedText: shownText, hadLineText: hasLineText })
		}
		textStartIndex = htmlTag.endIndex

		// a start tag of an omitted element leaves out everything until that element is closed
		if (htmlTag.isEndTag) {
			closeElement(openElements, htmlTag.tagName)
		} else if (!isStandaloneTag(documentHtml, htmlTag)) {
			openElement(openElements, htmlTag.tagName)
			if (openElements.omittedDepth === 0 && omittedElementNames.includes(htmlTag.tagName)) {
				openElements.omittedDepth = openElements.elementNames.length
			}
		}

		// write what Markdown has for the tag. the end of an omitted element ends its line too
		const markdownMark: string = openElements.omittedDepth === 0 ? toMarkdownMark({ htmlTag, hasLineText }) : ""
		textParts.push(markdownMark)
		hasLineText &&= !markdownMark
	}

	// keep the text after the last tag
	textParts.push(openElements.omittedDepth === 0 ? documentHtml.slice(textStartIndex) : "")

	// decode the entities. a line between two tags can have only spaces, so collapse the runs of blank lines last
	const textLines = toDecodedHtmlEntities(textParts.join("")).replaceAll("\u00a0", " ").split("\n")
	return textLines
		.map((textLine) => textLine.trimEnd())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim()
}

// every tag of a page, from the first to the last
function* readHtmlTags(documentHtml: string): Generator<HtmlTag> {
	// an opening bracket after the last closing bracket starts no tag
	const lastTagEndIndex = documentHtml.lastIndexOf(">") + 1
	const tagStartPattern = /<(!--|[!?]|\/?[a-z][^\s/>]*)/gi
	for (;;) {
		const tagStartMatch = tagStartPattern.exec(documentHtml)
		if (!tagStartMatch || tagStartMatch.index >= lastTagEndIndex) {
			return
		}

		// find where the tag ends, and continue there
		const rawTagName = tagStartMatch[1]?.toLowerCase() ?? ""
		const isEndTag = rawTagName.startsWith("/")
		const endIndex = findTagEndIndex({ documentHtml, rawTagName, searchStartIndex: tagStartPattern.lastIndex })
		yield { tagName: isEndTag ? rawTagName.slice(1) : rawTagName, isEndTag, startIndex: tagStartMatch.index, endIndex }
		tagStartPattern.lastIndex = endIndex
	}
}

// where a tag ends. a comment, a script or a style that never ends takes the rest of the page, as it does in a browser
function findTagEndIndex({
	documentHtml,
	rawTagName,
	searchStartIndex,
}: {
	documentHtml: string
	rawTagName: string
	searchStartIndex: number
}): number {
	// <!--> is a whole comment, so the dashes of its start also count for its end
	if (rawTagName === "!--") {
		const commentEndIndex = documentHtml.indexOf("-->", searchStartIndex - 2)
		return commentEndIndex < 0 ? documentHtml.length : commentEndIndex + 3
	}

	// only their own end tag ends a script or a style
	let bracketSearchStartIndex = searchStartIndex
	if (rawTagName === "script" || rawTagName === "style") {
		const endTagPattern = new RegExp(`</${rawTagName}(?=[\\s/>])`, "gi")
		endTagPattern.lastIndex = searchStartIndex
		bracketSearchStartIndex = endTagPattern.exec(documentHtml)?.index ?? documentHtml.length
	}

	// a quoted value of an attribute can hold a closing bracket, so go on behind each value
	const valueOrEndPattern = /=\s*(["'])|>/g
	valueOrEndPattern.lastIndex = bracketSearchStartIndex
	for (;;) {
		const valueOrEnd = valueOrEndPattern.exec(documentHtml)
		if (valueOrEnd?.[0] === ">") {
			return valueOrEndPattern.lastIndex
		}

		// a value or a tag that never ends takes the rest of the page too
		const valueEnd = valueOrEnd?.[1] ? documentHtml.indexOf(valueOrEnd[1], valueOrEndPattern.lastIndex) : -1
		if (valueEnd < 0) {
			return documentHtml.length
		}
		valueOrEndPattern.lastIndex = valueEnd + 1
	}
}

// whether a start tag opens no element: a comment, a script with its end, an element without an end tag or an empty
// drawing
function isStandaloneTag(documentHtml: string, { tagName, endIndex }: HtmlTag): boolean {
	const isWholeElement = /^(!|\?|script$|style$)/.test(tagName) || ELEMENTS_WITHOUT_END.has(tagName)
	return isWholeElement || (tagName === "svg" && documentHtml[endIndex - 2] === "/")
}

// whether the last line of the page has text so far, after this text was added to it
function hasTextOnLastLine({ addedText, hadLineText }: { addedText: string; hadLineText: boolean }): boolean {
	const lineStart = addedText.lastIndexOf("\n") + 1
	return /\S/.test(addedText.slice(lineStart)) || (hadLineText && lineStart === 0)
}

// open an element inside the open elements
function openElement({ elementNames, countByElementName }: OpenElements, elementName: string): void {
	elementNames.push(elementName)
	countByElementName.set(elementName, (countByElementName.get(elementName) ?? 0) + 1)
}

// close the innermost element of a name with everything inside it
// an end tag without a start tag closes nothing, because the count of its name is 0
function closeElement(openElements: OpenElements, elementName: string): void {
	const { elementNames, countByElementName, omittedDepth } = openElements
	let closedElementName: string | undefined
	while (closedElementName !== elementName && countByElementName.get(elementName)) {
		// close the innermost element until the named element is closed
		closedElementName = elementNames.pop() ?? elementName
		countByElementName.set(closedElementName, (countByElementName.get(closedElementName) ?? 1) - 1)
	}

	// the omitted element was the closed one or inside it
	if (elementNames.length < omittedDepth) {
		openElements.omittedDepth = 0
	}
}

// what Markdown writes for a tag: the mark of a heading or a list item, the end of a table cell, a new line, or nothing
function toMarkdownMark({ htmlTag, hasLineText }: { htmlTag: HtmlTag; hasLineText: boolean }): string {
	const { tagName, isEndTag } = htmlTag

	// a line or a cell ends
	if (isEndTag) {
		const cellEnd = tagName === "td" || tagName === "th" ? " | " : ""
		return LINE_ELEMENT_NAMES.has(tagName) ? "\n" : cellEnd
	}
	if (tagName === "br") {
		return "\n"
	}

	// a list item or a heading starts
	if (tagName === "li") {
		return "\n- "
	}
	const headingLevel = /^h([1-6])$/.exec(tagName)?.[1]
	if (headingLevel) {
		return `\n${"#".repeat(Number(headingLevel))} `
	}

	// a block that starts behind text starts a line of its own
	return hasLineText && LINE_ELEMENT_NAMES.has(tagName) ? "\n" : ""
}
