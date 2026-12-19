import { createHash } from "node:crypto"
import { posix } from "node:path"

// keep repository conventions tied to the source that supplied them
export type InspectionRulebook = {
	path: string
	scope: string
	digest: string
	text: string
	sections: { heading: string; firstLine: number; lastLine: number }[]
	isTextTruncated: boolean
}[]

/**
 * Checks whether a path names a rulebook document at any depth.
 */
export function isRulebookPath(path: string): boolean {
	return /(?:^|\/)(?:AGENTS\.md|CLAUDE\.md|CONTRIBUTING(?:\.[\w-]+)?|(?:glossary|vocabulary|domain(?:-model)?)(?:\.[\w-]+)?|\.agents\/skills\/.+\.md|\.cursor\/rules\/.+\.(?:mdc?|txt)|(?:glossary|domain)\/.+\.md)$/i.test(
		path,
	)
}

/**
 * Returns the directory governed by the rule source.
 */
export function rulebookScope(path: string): string {
	const parts = path.split("/")
	const index = parts.findIndex((part) => part === ".agents" || part === ".cursor")
	return parts.slice(0, index < 0 ? -1 : index).join("/")
}

// Pinned selections are immutable throughout one read. Never share this index across snapshots.
const indexes = new WeakMap<Map<string, string>, InspectionRulebook>()
/**
 * Returns the rulebook entries with the closest scope first. A long document keeps a preview of 2,000 characters.
 */
export function readInspectionRulebook(files: Map<string, string>, filePath?: string): InspectionRulebook {
	const cached = indexes.get(files)
	if (cached) {
		return applicableRulebookEntries(cached, filePath)
	}
	// retain matching ancestor rules and hash the entire document
	const rulebookEntries: InspectionRulebook = []
	for (const [path, text] of files) {
		if (!isRulebookPath(path)) {
			continue
		}
		const directoryPath = rulebookScope(path)

		rulebookEntries.push(indexGuide(path, directoryPath, text))
	}
	includeLinkedGuides(files, rulebookEntries)
	rulebookEntries.sort(
		(leftEntry, rightEntry) =>
			rightEntry.scope.length - leftEntry.scope.length || leftEntry.path.localeCompare(rightEntry.path),
	)
	indexes.set(files, rulebookEntries)
	return applicableRulebookEntries(rulebookEntries, filePath)
}

/**
 * Returns the entries that govern the file, or every entry if no file is given.
 */
export function applicableRulebookEntries<Entry extends { scope: string }>(
	rulebookEntries: Entry[],
	filePath?: string,
): Entry[] {
	return filePath
		? rulebookEntries.filter((rulebookEntry) => !rulebookEntry.scope || filePath.startsWith(`${rulebookEntry.scope}/`))
		: rulebookEntries
}

function includeLinkedGuides(files: Map<string, string>, rulebookEntries: InspectionRulebook): void {
	// Follow one level of local Markdown links inside the pinned selection only.
	const seen = new Set<string>()
	const linkedGuides = new Map<string, InspectionRulebook[number]>()
	for (const source of [...rulebookEntries]) {
		for (const match of files.get(source.path)?.matchAll(/\]\(([^\s#():]+\.(?:md|mdx|txt|rst))(?:#[^)]*)?\)/gi) ?? []) {
			// extract local guide links
			const link = match[1]
			if (!link || link.startsWith("/")) {
				continue
			}
			// resolve a guide relative to its source
			const path = posix.join(posix.dirname(source.path), link)
			const text = files.get(path)
			const scopedPath = JSON.stringify([source.scope, path])
			// skip missing or out-of-scope guides
			if (!text || path.startsWith("../") || seen.has(scopedPath) || isRulebookPath(path)) {
				continue
			}
			// Two modules can adopt the same guide. Parse it once and retain both scopes.
			seen.add(scopedPath)
			const guide = linkedGuides.get(path) ?? indexGuide(path, source.scope, text)
			linkedGuides.set(path, guide)
			rulebookEntries.push({ ...guide, scope: source.scope })
		}
	}
}

// Index every heading even when the preview is cut. The file tool can page the original lines.
function indexGuide(path: string, directoryPath: string, text: string): InspectionRulebook[number] {
	// initialize the opening section
	const lines = text.split("\n")
	const sections = [{ heading: "", firstLine: 1, lastLine: lines.length }]
	for (const [i, line] of lines.entries()) {
		// look for markdown headings
		const heading = line.match(/^#{1,6}\s+(.+)$/)?.[1]
		if (!heading) {
			continue
		}
		// close the previous section
		const previous = sections.at(-1)
		if (previous) {
			previous.lastLine = i
		}
		// start the next section
		sections.push({ heading, firstLine: i + 1, lastLine: lines.length })
	}
	return {
		path,
		scope: directoryPath,
		digest: createHash("sha256").update(text).digest("hex"),
		text: text.slice(0, 2000),
		sections: sections
			.filter((section) => section.lastLine >= section.firstLine)
			.slice(0, 32)
			.map((section) => ({ ...section, heading: section.heading.slice(0, 120) })),
		isTextTruncated: text.length > 2000,
	}
}
