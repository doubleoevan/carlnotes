import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTION_KINDS, type InspectionFindingType } from "@carlnotes/contracts/inspections"

// Share component path checks and isolate script code for Quality comparisons.
export const COMPONENT_PATH_PATTERN = /\.(?:vue|svelte)$/i
export const COMPONENT_ENTRY_PATTERN =
	/(?:^|\/)(?:(?:app|error)\.vue|(?:\+(?:page|layout|error|server)(?:\.server)?|hooks\.(?:client|server)|service-worker)\.(?:[jt]s|svelte)|(?:layouts|pages|middleware|plugins|params|server\/(?:api|routes|middleware))\/.*|.*\.(?:stories|story|test|spec)\.(?:vue|svelte))$/i

// Use the same settings in file selection and at the start of the reader stream.
export const COMPONENT_SETTINGS_PATTERN =
	/(?:^|\/)(?:(?:components|auto-imports)\.d\.ts|jsconfig\.json|(?:(?:(?:electron\.)?vite|svelte|nuxt|vue|quasar|wxt|rsbuild)\.config\.|quasar\.conf\.|webpack\.)(?:[^/]*\.)?[cm]?[jt]s)$/

/**
 * Lists the finding types available to this snapshot in both prompts and verification feedback.
 */
export function listSnapshotFindingTypes(
	kind: InspectionKind,
	hasComponents: boolean,
	hasSwift = false,
): InspectionFindingType[] {
	return INSPECTION_KINDS[kind].findingTypes.filter(
		(findingType) =>
			hasComponents ||
			(findingType !== "deepWatchOnGrowingData" && (hasSwift || findingType !== "sequentialPageRequests")),
	)
}

function countScriptLines(body: string): number {
	const script = body.trim()
	return script ? script.split("\n").length : 0
}

/**
 * Preserves original line offsets for clone matches and counts only the script bodies for structure.
 */
export function readComponentScripts(path: string, text: string): { sourceCode: string; scriptLineCount?: number } {
	if (!COMPONENT_PATH_PATTERN.test(path)) {
		return { sourceCode: text }
	}
	const parts: string[] = []
	let scriptLineCount = 0
	let previousEnd = 0
	// Consume each opening marker once even when a malformed block has no closing tag.
	const opening = /<!--|<script\b/gi
	const attributes = /(?:[^>"']|"[^"]*"|'[^']*')*>/y
	const closing = /<\/script\s*>/gi
	for (let marker = opening.exec(text); marker; marker = opening.exec(text)) {
		if (marker[0] === "<!--") {
			const endComment = text.indexOf("-->", opening.lastIndex)
			// Skip commented script tags.
			if (endComment < 0) {
				break
			}
			opening.lastIndex = endComment + 3
			continue
		}
		// Skip external scripts and include newlines in multiline attributes only as offsets.
		attributes.lastIndex = opening.lastIndex
		const tag = attributes.exec(text)
		if (!tag) {
			break
		}
		opening.lastIndex = attributes.lastIndex
		// Ignore a self-closing external script.
		if (tag[0].endsWith("/>")) {
			continue
		}
		const bodyStart = opening.lastIndex
		closing.lastIndex = bodyStart

		// Count only script lines, while retaining blank template lines in the clone search.
		const endScript = closing.exec(text)
		const bodyEnd = endScript?.index ?? text.length
		const body = text.slice(bodyStart, bodyEnd)
		scriptLineCount += countScriptLines(body)
		parts.push(text.slice(previousEnd, bodyStart).replace(/[^\n]+/g, ""), body)
		// End at the first unterminated block.
		if (!endScript) {
			break
		}
		previousEnd = bodyEnd
		opening.lastIndex = closing.lastIndex
	}
	return { sourceCode: parts.join(""), scriptLineCount }
}
