import { type SkillEntry, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import { toVersionRules } from "../inspections/packageVersions"
import { renderSkillFiles } from "./renderSkillFiles"

const changesPerReference = 32
const topicIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Summarize the checked span of each major without changing the open ranges in the entries.
function describeSkillVersions(entries: SkillEntry[]) {
	const { registry, name } = entries[0]!
	const { compareVersions } = toVersionRules(registry)
	const versionsByMajor = new Map<string, { first: string; last: string }>()
	for (const entry of entries) {
		const first = entry.range.slice(2).split(" ")[0]!
		const major = first.split(".")[0]!
		const span = versionsByMajor.get(major) ?? { first, last: entry.checkedThrough }
		// Compare releases with the registry's version rules.
		if (compareVersions(first, span.first) < 0) {
			span.first = first
		}
		if (compareVersions(entry.checkedThrough, span.last) > 0) {
			span.last = entry.checkedThrough
		}
		versionsByMajor.set(major, span)
	}
	// Keep the full checked endpoints when they fit in the front matter.
	const majors = [...versionsByMajor.keys()].sort((a, b) =>
		compareVersions(versionsByMajor.get(a)!.first, versionsByMajor.get(b)!.first),
	)
	const versions = majors
		.map((major) => {
			const { first, last } = versionsByMajor.get(major)!
			return first === last ? first : `${first} to ${last}`
		})
		.join(", ")
	// Describe the trigger without advertising or free-form text.
	const describeUse = (scope: string) =>
		`Lists tested changes in the ${registry} package ${name}, ${scope}, with fixes. Use when writing, reviewing or upgrading code that imports ${name}.`
	const versionSummary = describeUse(`versions ${versions}`)
	if (versionSummary.length < 1024) {
		return versionSummary
	}
	// Keep even very long package histories within the agent description limit.
	const majorSummary = describeUse(`major versions ${majors.join(", ")}`)
	return majorSummary.length < 1024
		? majorSummary
		: describeUse(`selected majors from ${majors[0]} to ${majors.at(-1)}`)
}

// Keep one external link per guide. Put its number next to each change.
function additionalGuideLinks(guides: string[]) {
	const lines: string[] = []
	for (let i = 1; i < guides.length; i += 3) {
		lines.push(
			guides
				.slice(i, i + 3)
				.map((url, j) => `[Guide ${i + j + 1}](${url})`)
				.join(" · "),
		)
	}
	return lines.length ? ["", "## Other guides", "", ...lines] : []
}

// Rebuild every published byte from validated package data and the public Topic assignment.
export function renderSkillPublication(packageKey: string, entries: SkillEntry[], topicId: string | null, missing = 0) {
	const files = renderSkillFiles(packageKey, entries, missing)
	if (!entries.length) {
		return files
	}
	if (typeof topicId !== "string" || topicId.length !== 36 || !topicIdPattern.test(topicId) || entries.length > 200) {
		throw Error("Invalid Skill publication")
	}
	// Preserve the stable ID when the Topic title changes.
	const slug = toSkillSlug(packageKey)
	const root = `skills/${slug}/`
	files[`${root}coverage.json`] = `${JSON.stringify({ missing, topicId, format: 2 }, null, 2)}\n`
	const guides = [...new Set(entries.map((entry) => entry.source))].sort()
	const primaryGuide = guides.find((url) => /migrat|upgrade|changelog/i.test(url)) ?? guides[0]!
	guides.splice(guides.indexOf(primaryGuide), 1)
	guides.unshift(primaryGuide)
	// Order by API, then by immutable entry ID even when several changes use the same API.
	const orderedEntries = [...entries].sort((a, b) => {
		if (a.api !== b.api) {
			return a.api < b.api ? -1 : 1
		}
		return a.id < b.id ? -1 : 1
	})
	// Teach version selection before listing any API.
	const header = [
		"---",
		`name: ${slug}`,
		`description: ${describeSkillVersions(orderedEntries)}`,
		"---",
		"",
		// Keep the credit separate from the agent selection metadata.
		`# ${orderedEntries[0]!.name}`,
		"",
		`Tested and kept up to date by [CarlNotes](https://carlnotes.com/topics/${topicId})`,
		"",
		// Apply an upgrade against the target release.
		"1. Find the installed version in the project’s lockfile.",
		"2. Use only entries whose range contains that version.",
		"3. For an upgrade, use the target version instead.",
		"",
		// Identify the primary guide once.
		`Covers ${entries.length} of ${entries.length + missing} listed changes. See the [official guide](${primaryGuide}) (Guide 1) for details.`,
		"",
		"## Changes",
		"",
	]
	// Keep the API, range, evidence and remedy together at every destination.
	const details = orderedEntries.map((entry, i) => [
		`### Change ${i + 1}`,
		"",
		`\`${entry.api}\` applies to \`${entry.range}\`. Checked through \`${entry.checkedThrough}\`. Guide ${guides.indexOf(entry.source) + 1}.`,
		"",
		`- Look for ${entry.lookFor}`,
		`- **Why** ${entry.why}`,
		`- **Fix** ${entry.fix}`,
		"",
	])
	// Count the actual lines before choosing between inline and linked details.
	const sources = additionalGuideLinks(guides)
	const useReferences = header.length + orderedEntries.length + sources.length + details.flat().length > 400
	const changeIndex = orderedEntries.map((entry, i) => {
		const page = useReferences ? `references/changes-${Math.floor(i / changesPerReference) + 1}.md` : ""
		// Keep the checked condition intact so two uses of one API stay distinguishable.
		const entryLink = `[\`${entry.api}\`](${page}#change-${i + 1})`
		const changeSummary = entry.why.startsWith(entry.api + " ") ? entry.why.slice(entry.api.length + 1) : entry.why
		return `- ${entryLink} · ${changeSummary} · \`${entry.range}\``
	})
	// Link directly to each detail, keeping the index and guide links in SKILL.md.
	const lines = [...header, ...changeIndex, ...sources]
	if (useReferences) {
		for (let i = 0; i < orderedEntries.length; i += changesPerReference) {
			const group = details.slice(i, i + changesPerReference).flat()
			// Keep reference files directly under the one allowed directory.
			files[`${root}references/changes-${i / changesPerReference + 1}.md`] = [
				`# ${orderedEntries[0]!.name} changes`,
				"",
				...group,
			].join("\n")
		}
	} else {
		lines.push("", ...details.flat().slice(0, -1))
	}
	// Replace the draft document without changing entry or check digests.
	files[`${root}SKILL.md`] = `${lines.join("\n")}\n`
	return files
}
