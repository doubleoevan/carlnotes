import {
	type PublishedSkill,
	type SkillEntry,
	type SkillEvidence,
	skillPackageKey,
} from "@carlnotes/contracts/packageSkills"
import type { SkillProposal, SkillRepair } from "./proposeSkillEntries"
import { skillContainsVersion, skillDigest } from "./renderSkillFiles"
import { migrationSourceText } from "./skillMigrationAdvice"

export const skillGuideBudget = 10
export const skillGuideReads = [1, 2, 3] as const
export type SkillReadFocus = { pass: 1 | 2 | 3; sections: string[]; covered: string[] }

// Keep compiler, runtime and stored-value checks on the same function distinct.
export function skillProofKey(entry: SkillEntry) {
	const { registry, name, changedAt, check } = entry
	const subject = "bad" in check ? check.bad : entry.id
	return skillDigest([registry, name, changedAt, check.mode, subject])
}

// Use the first working proof of a change regardless of wording.
export function joinSkillProofs(entries: SkillEntry[]) {
	const seen = new Set<string>()
	const ids = new Set<string>()
	return entries.filter((entry) => {
		const key = skillProofKey(entry)
		if (seen.has(key) || ids.has(entry.id)) {
			return false
		}
		// Keep the first proof in guide order.
		ids.add(entry.id)
		seen.add(key)
		return true
	})
}

function guideParagraphs(source: string) {
	const clean = migrationSourceText(source)
	const chunks = clean.split(/\n(?=\s*(?:#{1,6} |[-*+] |\d+\. |\|))|\n\s*\n+/)
	// Preserve technical identifiers and omit fences, headings with only version numbers and URLs.
	return [
		...new Set(
			chunks
				.map((s) =>
					s
						.replace(/https?:\/\/\S+/g, "")
						.replace(/\s+/g, " ")
						.trim(),
				)
				.filter((s) => /[a-z]{3}/i.test(s) && !/^\s*```\s*$/.test(s)),
		),
	]
}

function mentionedBy(entry: SkillEntry) {
	const { api, check } = entry
	if (check.mode === "removed" || check.mode === "export" || check.mode === "modifier") {
		return check.member
	}
	// Use the public subpath for a module-level claim.
	if (check.mode === "import" || check.mode === "commonjs") {
		return check.path
	}
	return api
}

// Prioritize paragraphs with no checked call and named operations with no entry yet.
export function uncoveredSkillSections(
	source: SkillEvidence,
	entries: SkillEntry[],
	pass: 2 | 3,
	missing: string[] = [],
	published: PublishedSkill["entries"] = [],
): SkillReadFocus | undefined {
	const paragraphs = guideParagraphs(source.text)
	const covered = [...new Set([...entries.map(mentionedBy), ...published.map((entry) => entry.api)])]
	const operations = entries.map((e) => JSON.stringify(e.check)).join("\n")
	// Use identifiers from the source. Never put a previous answer into the next section as an instruction.
	const sections = paragraphs.filter((paragraph) => {
		if (missing.some((line) => line.split(/\W+/).some((word) => word.length > 3 && paragraph.includes(word)))) {
			return true
		}
		const identifiers = Array.from(
			paragraph.matchAll(/`([A-Za-z_$][\w./:$-]+)|\b([A-Za-z_$]\w+)\s*\(/g),
			(m) => (m[1] ?? m[2])!,
		)
		if (identifiers.some((id) => !operations.includes(id))) {
			return true
		}
		// Include prose-only changes with no covered API.
		if (
			!covered.some((api) => paragraph.includes(api)) &&
			/\b(?:remove[ds]?|instead|no longer|throws?|changed?|require[ds]?|renamed?|replaced?|previously|rejects?|now|invalid|defaults?)\b/i.test(
				paragraph,
			)
		) {
			return true
		}
		return !entries.length
	})
	// Return to the full excerpt when a gap names no specific paragraph.
	if (!sections.length && missing.length) {
		sections.push(...paragraphs)
	}
	if (!sections.length) {
		return
	}
	// Inspect the other end of a dense list on the final pass.
	const ordered = pass === 2 ? sections : sections.toReversed()
	return {
		pass,
		// Describe the actual condition. One proved call cannot cover every use of an API.
		covered: describeCoveredChanges([...entries, ...published]),
		sections: ordered.slice(0, 14).map((s) => s.slice(0, 360)),
	}
}

// Separate transport retries from a validation or proof repair.
export function incompleteSkillAnswer(truncated: boolean, proposals: SkillProposal[], repair?: SkillRepair) {
	return (
		truncated ||
		proposals.some((p) => p.invalidReply || p.reason === "Missing proposal in incomplete response") ||
		Boolean(repair && proposals.length !== 1)
	)
}

export function needsSkillRewrite(reason: string) {
	return /^(?:Untrusted prose|Unverified option name|Unverified route literal|Uncited route literal|Unsupported link|Describe |Remove literal test data|Unobserved (?:generalization|input|method|exception|value)|Unsupported (?:consequence|reference|removal)|(?:lookFor|why|fix) )/.test(
		reason,
	)
}

// Model prose may change. Keep the exact check, API, range and observation supplied for the rewrite.
export function sameSkillRewrite(original: unknown, rewritten: unknown) {
	function proof(value: unknown) {
		if (!value || typeof value !== "object" || !("check" in value)) {
			return
		}
		// Compare every non-prose property, including the original check.
		const copy = { ...value } as Record<string, unknown>
		for (const key of ["why", "lookFor", "fix", "replacement"]) {
			delete copy[key]
		}
		return skillDigest(copy)
	}
	// Reject repairs without an identifiable original check.
	const digest = proof(original)
	return !!digest && digest === proof(rewritten)
}

// Divide a long retry at the nearest complete paragraph, without dropping either side.
export function splitIncompleteGuide(source: SkillEvidence, retry: number, focus?: SkillReadFocus) {
	if (retry < 2 || source.text.length < 400) {
		return
	}
	// Preserve the boundary heading when splitting an oversized section.
	const text = migrationSourceText(source.text)
	const first = text.indexOf("\n")
	if (first < 1 || first > 240) {
		return
	}
	const header = text.slice(0, first + 1)
	const rest = text.slice(first + 1)
	// Prefer a heading or paragraph break. Never split an example in the middle of a line.
	const center = rest.length / 2
	const boundaries = [...rest.matchAll(/\n(?=\s*\n|#{1,5} |[-*+] |\|[ \t]*\n)/g)].map((m) => m.index + 1)
	const nearCenter = (offset: number) => offset > center / 2 && offset < center * 1.5
	// Fall back to a complete line for plain lists and wrapped declarations.
	const candidates = boundaries.some(nearCenter) ? boundaries : Array.from(rest.matchAll(/\n/g), (m) => m.index + 1)
	const split = candidates.filter(nearCenter).sort((a, b) => Math.abs(a - center) - Math.abs(b - center))[0]
	if (!split) {
		return
	}
	// Preserve every public line while scoping each request to its own uncovered sections.
	return [rest.slice(0, split), rest.slice(split)].map((part) => ({
		source: { ...source, text: header + part },
		focus: focus
			? { ...focus, sections: focus.sections.filter((section) => part.includes(section.slice(0, 30))) }
			: undefined,
	}))
}

// Treat a later commit of the same GitHub guide as the same source for coverage hints only.
function guidePath(url: string) {
	return url.replace(/^(https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/)[a-f0-9]{40}\//, "$1")
}

/** Keep the first read independent of unrelated guides, versions and APIs. */
export function publishedChangesInSection(source: SkillEvidence, entries: PublishedSkill["entries"]) {
	const key = skillPackageKey({ registry: source.registry ?? "npm", name: source.name })
	return entries.filter(
		(entry) =>
			skillPackageKey(entry) === key &&
			guidePath(entry.source) === guidePath(source.url) &&
			skillContainsVersion({ registry: entry.registry, range: entry.range }, source.version) &&
			source.text.includes(entry.api.split(".").at(-1)!),
	)
}

/** Point the first read away from changes already proved for this section. */
export function focusOnUncoveredChanges(matching: PublishedSkill["entries"]): SkillReadFocus | undefined {
	if (!matching.length) {
		return
	}
	// Give the writer the exact condition alongside each API. A second change may have the same name.
	return { pass: 1, sections: [], covered: describeCoveredChanges(matching) }
}

/** Keep each distinct observation visible in the bounded hints. */
function describeCoveredChanges(entries: PublishedSkill["entries"]) {
	return [...new Set(entries.map((entry) => (entry.api + " — " + entry.why).slice(0, 160)))].slice(0, 48)
}
