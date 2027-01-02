// the Sätteri plugin that draws a programming language's logo before its name in a heading.
// the page's Markdown stays plain text

import type { Element } from "hast"
import type { HastPluginDefinition } from "satteri"
import {
	type SimpleIcon,
	siDotnet,
	siGo,
	siJavascript,
	siKotlin,
	siOpenjdk,
	siPhp,
	siPython,
	siRuby,
	siRust,
	siSvelte,
	siSwift,
	siTypescript,
	siVuedotjs,
} from "simple-icons"

// each language with its logo. the icon package has none for Java and C#, so they show OpenJDK's and .NET's logos
export const LANGUAGE_LOGOS: Record<string, SimpleIcon> = {
	TypeScript: siTypescript,
	JavaScript: siJavascript,
	Vue: siVuedotjs,
	Svelte: siSvelte,
	Python: siPython,
	Go: siGo,
	Rust: siRust,
	Java: siOpenjdk,
	Kotlin: siKotlin,
	PHP: siPhp,
	"C#": siDotnet,
	Ruby: siRuby,
	Swift: siSwift,
}

// the logos that are too dark for the dark theme, so they take the heading's text color
const TOO_DARK_LOGOS = new Set([siDotnet, siOpenjdk, siRust])

/**
 * Returns the plugin that adds the logos to each heading that only names languages, such as "Java and Kotlin".
 */
export function languageLogoPlugin(): HastPluginDefinition {
	return {
		name: "language-logo",
		element: {
			filter: ["h2"],
			visit: (headingElement, hastContext) => {
				// add the logos only if the heading names nothing but languages
				const [headingTextNode] = headingElement.children
				const headingLanguages = headingTextNode?.type === "text" ? headingTextNode.value.split(" and ") : []
				const languageLogos = headingLanguages.flatMap((languageName) => LANGUAGE_LOGOS[languageName] ?? [])
				if (languageLogos.length > 0 && languageLogos.length === headingLanguages.length) {
					hastContext.prependChild(headingElement, toLanguageLogosElement(languageLogos))
				}
			},
		},
	}
}

// the logos in the heading's text size, hidden from a screen reader because the heading names the languages
function toLanguageLogosElement(languageLogos: SimpleIcon[]): Element {
	return {
		type: "element",
		tagName: "span",
		properties: { ariaHidden: "true", style: "white-space: nowrap" },
		children: languageLogos.map((languageLogo) => ({
			type: "element",
			tagName: "svg",
			properties: {
				viewBox: "0 0 24 24",
				fill: TOO_DARK_LOGOS.has(languageLogo) ? "currentColor" : `#${languageLogo.hex}`,
				style: "display: inline; width: 0.9em; height: 0.9em; margin-inline-end: 0.35em; vertical-align: -0.08em",
			},
			children: [{ type: "element", tagName: "path", properties: { d: languageLogo.path }, children: [] }],
		})),
	}
}
