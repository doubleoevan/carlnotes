import type { PublishedSkill } from "@carlnotes/contracts/packageSkills"

/**
 * Read the published changes inline, including those in a long Skill's reference files.
 * Keep the source beside each change and only allow links from the publication.
 */
export function toSkillGuide({ entries }: PublishedSkill): { note: string; allowedUrls: Set<string> } {
	const lines: string[] = []
	const allowedUrls = new Set<string>()

	// Keep the Markdown labels and code spans separate from the checked text.
	for (const entry of entries) {
		allowedUrls.add(entry.source)
		lines.push(
			"",
			`## ${entry.api}`,
			"",
			`Applies to \`${entry.range}\`. Checked through \`${entry.checkedThrough}\`. \u00a0[source](<${entry.source}>)`,
			"",
			`- **Look for** ${entry.lookFor}`,
			`- **Why** ${entry.why}`,
			`- **Fix** ${entry.fix}`,
		)
	}
	return { note: lines.join("\n"), allowedUrls }
}
