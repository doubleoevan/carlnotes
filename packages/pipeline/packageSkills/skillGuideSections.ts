import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { migrationSourceText } from "./skillMigrationAdvice"

type Guide = Omit<SkillEvidence, "text">

// Extract only a migration heading or a release number at the start of a heading.
function releaseHeading(line: string) {
	const title = line
		.replace(/^#{1,2}\s+/, "")
		.replaceAll("[", "")
		.trim()
	const target = title.match(
		/^(?:.*?\b(?:to|upgrade to|upgrading to)\s+(?:[a-z-]+\s+)?|[A-Za-z-]+\s+(?=v?\d+.*upgrade guide))v?(\d+(?:\.\d+){0,2})(?=\b)/i,
	)?.[1]
	if (target && /\b(?:upgrade|upgrading|migrat\w*|v?\d+[.]\d+.*to)\b/i.test(title)) {
		return target
	}
	return title.match(/^v?(\d+\.\d+\.\d+)(?=\b)/)?.[1]
}

// Use a guide's named major or minor only if the registry lists a stable boundary.
function stableBoundary(guide: Guide, target: string) {
	return guide.versions.find((version) => {
		const label = version.replace(/^v/, "")
		return label === target || label.startsWith(`${target}.`)
	})
}

function documentationTarget(url: string) {
	const path = new URL(url).pathname
	return (
		path.match(/\/v(\d+)\/(?:changelog|migration|upgrad)/i)?.[1] ??
		path.match(/(?:upgrade|upgrading|migrate)(?:-v?[\d.]+)?-to-v?(\d+)/i)?.[1] ??
		path.match(/\/(\d+)_\d+_\d+\/MIGRATE/i)?.[1]
	)
}

// Never give a changelog's earlier release credit for an unrelated newer heading.
function releaseGroups(guide: Guide, body: string) {
	const major = guide.version.replace(/^v/, "").split(".")[0]
	const groups = new Map<string, string[]>()
	let target = documentationTarget(guide.url)
	if (guide.url.includes("/releases/tag/")) {
		target = guide.version.replace(/^v/, "")
	}
	let inFence = false
	// Match release headings outside code. An unsupported new major stays out.
	for (const line of body.split("\n")) {
		if (/^\s*(?:~~~|\x60{3})/.test(line)) {
			inFence = !inFence
		}
		if (!inFence && /^#{1,2}\s/.test(line)) {
			target = releaseHeading(line) ?? target
		}
		// Keep only sections in the selected release family.
		if (!target || target.split(".")[0] !== major) {
			continue
		}
		if (!groups.has(target)) {
			groups.set(target, [])
		}
		// Keep the original order within a release.
		groups.get(target)!.push(line)
	}
	return groups
}

// Count only breaking changes from a long changelog. Keep complete migration guides.
function relevantSection(source: string, fullGuide: boolean) {
	return (
		fullGuide ||
		/\b(?:break(?:s|ing)?|remov(?:e[sd]?|al)|migration|changed?|replace[sd]?|requires?|renamed?|incompatib\w*|no longer|unsupported|drop(?:ped|s)?)\b/i.test(
			source,
		)
	)
}

// Keep section headings inside code examples as part of that example.
function* migrationSections(text: string) {
	let lines: string[] = []
	let fence: string | undefined
	for (const line of text.split("\n")) {
		const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
		if (marker) {
			fence = !fence ? marker : marker.startsWith(fence) ? undefined : fence
		}
		// Start a separate request at each real heading.
		if (!fence && /^#{1,5} /.test(line) && lines.length) {
			yield lines.join("\n")
			lines = []
		}
		lines.push(line)
	}
	// Emit the final section even when the last line ends without a newline.
	if (lines.length) {
		yield lines.join("\n")
	}
}

// Ignore a trailing navigation list only when it repeats at least three actual headings.
function withoutGuideNavigation(text: string) {
	const navigation = [...text.matchAll(/\n(?:#{1,6}[ \t]*\n)?[ \t]*(?:on this page|table of contents)[ \t]*\n/gi)].at(
		-1,
	)
	if (!navigation) {
		return text
	}
	const before = text.slice(0, navigation.index)
	const after = text.slice(navigation.index + navigation[0].length)
	// Keep prose or another section after the navigation label.
	if (/^#{1,6} |^```|^~~~/m.test(after)) {
		return text
	}
	const titles = new Set(Array.from(before.matchAll(/^#{1,6}[ \t]+(.+)$/gm), (match) => match[1]!.trim()))
	const rows = after
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
	// Keep the text unless the footer repeats distinct section titles.
	const earlierLines = new Set(before.split("\n").map((line) => line.replace(/^#{1,6}\s+/, "").replace(/\s/g, "")))
	if (
		rows.some((line) => line.length > 120 || !earlierLines.has(line.replace(/\s/g, ""))) ||
		new Set(rows.filter((row) => titles.has(row))).size < 3
	) {
		return text
	}
	// Discard only the repeated navigation.
	return before
}

// Break a dense list at item boundaries before it can exhaust a writer response.
function* splitLongMigrationLists(section: string) {
	const blocks = section.split(/\n(?=(?:[-*+] |\|[ \t]*(?:\n|$)))/)
	if (blocks.length <= 7 || /^```|^~~~/m.test(section)) {
		yield section
		return
	}
	const introduction = blocks.shift()!
	// Preserve the heading and the explanation of what the list describes.
	const prefix = introduction.length <= 650 ? introduction : introduction.split("\n")[0]!
	for (let offset = 0; offset < blocks.length; offset += 6) {
		yield [offset === 0 ? introduction : prefix, ...blocks.slice(offset, offset + 6)].join("\n")
	}
}

function* splitLongGuideSections(content: string) {
	// Prefer a complete paragraph, then a line, when one section exceeds the input allowance.
	let rest = content
	while (rest.length > 2400) {
		const paragraph = rest.lastIndexOf("\n\n", 2400)
		const line = rest.lastIndexOf("\n", 2400)
		let boundary = paragraph > 1200 ? paragraph : line > 1200 ? line : 2400
		if (/[\uD800-\uDBFF]/.test(rest[boundary - 1]!)) {
			boundary--
		}
		// Preserve the remainder even when it is shorter than a normal section.
		yield rest.slice(0, boundary)
		rest = rest.slice(boundary).trimStart()
	}
	if (rest.trim()) {
		yield rest
	}
}

// Keep a change heading with its examples. Never pack a dense list with the next change.
function groupExcerpts(text: string, fullGuide: boolean) {
	const excerpts: string[] = []
	let pending = ""
	const sections = Array.from(migrationSections(withoutGuideNavigation(text)))
	for (const section of sections.flatMap((section) => Array.from(splitLongMigrationLists(section)))) {
		// Attach a short parent heading to the next section.
		const content = pending + section
		if (content.trim().length < 40 && !relevantSection(content, false)) {
			pending = content + "\n"
			continue
		}
		// Keep full guides intact and restrict release histories to changes.
		pending = ""
		if (!relevantSection(content, fullGuide)) {
			continue
		}
		excerpts.push(...splitLongGuideSections(content))
	}
	// Retain the last short change even when it has no following heading.
	if (pending.trim() && relevantSection(pending, fullGuide) && migrationSourceText(pending)) {
		excerpts.push(pending)
	}
	return excerpts
}

export function releaseGuideSections(guide: Guide, body: string): SkillEvidence[] {
	const clean = migrationSourceText(body)
	const groups = releaseGroups(guide, clean)
	const fullGuide = !/\/CHANGELOG\.mdx?$/i.test(guide.url)
	const result: SkillEvidence[] = []
	// Locate each heading in the ordered release history.
	for (const [label, lines] of groups) {
		const version = stableBoundary(guide, label)
		if (!version) {
			continue
		}
		// Repeat the original published boundary for every bounded excerpt.
		for (const chunk of groupExcerpts(lines.join("\n"), fullGuide)) {
			const title = `## v${version.replace(/^v/, "")}`
			result.push({ ...guide, version, text: `${title}\n${chunk.trim()}` })
		}
	}
	return result
}
