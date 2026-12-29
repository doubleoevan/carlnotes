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

// Pack complete sections together to leave enough room for the follow-up reads.
function groupExcerpts(text: string, fullGuide: boolean) {
	const chunks: string[] = []
	let chunk = ""
	for (const paragraph of text.split(/\n(?=#{1,5} |\n)/)) {
		if (!relevantSection(paragraph, fullGuide) && !chunk) {
			continue
		}
		// Flush full sections before starting another.
		if (chunk.length + paragraph.length > 6000 && chunk.trim()) {
			chunks.push(chunk)
			chunk = ""
		}
		// Keep the beginning and end of a long example within the bounded guide.
		for (const part of paragraph.match(/[\s\S]{1,6000}/gu) ?? []) {
			if (chunk.length + part.length > 6000) {
				chunks.push(chunk)
				chunk = ""
			}
			// Preserve the line boundary in the next excerpt.
			chunk += `${part}\n`
		}
	}
	if (chunk.trim()) {
		chunks.push(chunk)
	}
	return chunks.filter((t) => t.length >= 40 && relevantSection(t, fullGuide))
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
