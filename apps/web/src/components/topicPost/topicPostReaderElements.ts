import { MAX_TOPIC_POST_HTML_DEPTH } from "@carlnotes/contracts/topicPosts"
import { toNoteLinkUrl } from "@carlnotes/core/lib/noteFormats"
import { toTopicPostDisplayHtml } from "@carlnotes/core/lib/topicPostBodyHtml"
import { Parser, parseDocument } from "htmlparser2"
import { type CSSProperties, createElement, type MouseEvent, type ReactNode } from "react"
import { openInNewTab } from "@/lib/externalLinks"

// The API sanitizes the stored body. This second allowlist gives React text and known props on both renders.
const BODY_TAGS = new Set([
	"p",
	"br",
	"b",
	"i",
	"u",
	"s",
	"code",
	"a",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"ul",
	"ol",
	"li",
	"blockquote",
	"codeblock",
	"img",
	"input",
	"label",
])
const TEXT_BREAK_TAG = /^(?:p|br|li|h[1-6]|blockquote|codeblock)$/
type BodyNode = ReturnType<typeof parseDocument>["children"][number]

export function toTopicPostReaderElements(html: string): ReactNode {
	// Older Topic Posts may predate the editor's limit. Preserve their text before expanding lists or creating React elements.
	if (html.indexOf("<", MAX_TOPIC_POST_HTML_DEPTH) !== -1) {
		// track nesting and collect the text
		let depth = 0
		let tooDeep = false
		const text: string[] = []
		const parser = new Parser({
			// preserve breaks from block tags
			onopentag: (name) => {
				if (TEXT_BREAK_TAG.test(name)) {
					text.push("\n")
				}
				// detect excessive nesting
				if (++depth > MAX_TOPIC_POST_HTML_DEPTH) {
					tooDeep = true
				}
			},
			onclosetag: (name) => {
				if (TEXT_BREAK_TAG.test(name)) {
					text.push("\n")
				}
				depth--
			},
			ontext: (part) => {
				text.push(part)
			},
		})
		parser.end(html)
		if (tooDeep) {
			return text.join("").trim()
		}
	}
	return parseDocument(toTopicPostDisplayHtml(html)).children.map(toReaderElement)
}

function toReaderElement(node: BodyNode, index: number): ReactNode {
	if (node.type === "text") {
		return node.data
	}
	// Older stored documents wrap their allowed body in a full HTML document.
	if (node.type === "tag" && (node.name === "html" || node.name === "body")) {
		return node.children.map(toReaderElement)
	}
	// drop unsupported nodes
	if (node.type !== "tag" || !BODY_TAGS.has(node.name)) {
		return null
	}
	// prepare properties and handle line breaks
	const { name, attribs } = node
	const props: Record<string, unknown> = { key: index }
	if (name === "br") {
		return createElement(name, props)
	}
	// convert images and inputs separately
	if (name === "img") {
		return toReaderImage(attribs, index)
	}
	if (name === "input") {
		return createElement("input", {
			...props,
			type: "checkbox",
			checked: "checked" in attribs,
			readOnly: true,
			"aria-label": attribs["aria-label"],
		})
	}
	// set the link properties
	if (name === "a") {
		Object.assign(props, toLinkProps(attribs.href))
	}
	// preserve checklist metadata
	if (name === "ul" && attribs["data-type"] === "checkbox") {
		props["data-type"] = "checkbox"
	}
	// carry the language into the code block
	if (name === "codeblock") {
		props["data-language"] = attribs["data-language"]
		props.className = "topic-post-code-block"
	}

	props.style = toReaderStyle(name, attribs.style)
	return createElement(name, props, node.children.map(toReaderElement))
}

// The host handles normal clicks; modified clicks keep the native anchor behavior.
function toLinkProps(value?: string): Record<string, unknown> {
	const props: Record<string, unknown> = {}
	// resolve a usable note link
	const href = value ? toNoteLinkUrl(value) : null
	if (href) {
		props.href = href
		// handle ordinary clicks in a new tab
		props.onClick = (event: MouseEvent<HTMLAnchorElement>) => {
			if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
				event.preventDefault()
				openInNewTab(href)
			}
		}
	}
	// set the target and isolation attributes
	props.target = "_blank"
	props.rel = "noopener noreferrer"
	return props
}

function toReaderImage(attribs: Record<string, string>, key: number): ReactNode {
	// React escapes the strings. Only a web image can occupy a stored image box.
	const src = attribs.src
	if (!src || !/^https?:$/.test(URL.parse(src, "https://localhost")?.protocol ?? "")) {
		return null
	}
	return createElement("img", {
		key,
		src,
		alt: attribs.alt ?? "",
		width: Number(attribs.width) || undefined,
		height: Number(attribs.height) || undefined,
		"data-align": attribs["data-align"],
		decoding: "async",
		loading: attribs.loading === "eager" ? "eager" : "lazy",
		fetchPriority: attribs.fetchpriority === "high" ? "high" : undefined,
	})
}

function toReaderStyle(name: string, value?: string): CSSProperties {
	// Only the editor's three alignments and a numeric list indent can reach a style declaration.
	const style: CSSProperties & { "--et-ol-digits"?: number } = {}
	const align = /(?:^|;)\s*text-align:\s*(left|center|right)(?:\s*;|$)/.exec(value ?? "")?.[1]
	if (align === "left" || align === "center" || align === "right") {
		style.textAlign = align
	}
	// reserve space for ordered list digits
	const digits = name === "ol" && /--et-ol-digits:\s*(\d+)/.exec(value ?? "")?.[1]
	if (digits) {
		style["--et-ol-digits"] = Number(digits)
	}
	return style
}
