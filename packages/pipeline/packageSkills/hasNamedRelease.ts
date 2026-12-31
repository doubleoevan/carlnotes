// tells which guide sections and which pages name the releases of their changes
import { readSkillProposals, skillMigrationText } from "./proposeSkillEntries"
import type { SkillEvidence } from "./skillGuideSources"

// a writer's response with one empty entry. the first thing that readSkillProposals checks is the section's release
const EMPTY_ENTRY_RESPONSE = JSON.stringify({ changes: ["change"], entries: [{}] })

// the reasons with which it refuses an entry of a section that names no release: npm's, and every other registry's
const MISSING_RELEASE_REASONS = ["No published change boundary", "Missing release or predecessor"]

/**
 * Tells whether a guide section names the release that made its changes. Every entry of a section that names none is
 * refused.
 */
export function hasNamedRelease(guideSection: SkillEvidence): boolean {
	const text = skillMigrationText(guideSection.text)
	const [skillProposal] = readSkillProposals(EMPTY_ENTRY_RESPONSE, { ...guideSection, text })
	return !MISSING_RELEASE_REASONS.includes(skillProposal?.reason ?? "")
}

/**
 * Tells whether most sections of a page name their release. On the changelogs of ten packages at least 88% of them do,
 * and on the migration pages that hid four of these changelogs at most 10%.
 */
export function isReleasePage(pageSections: SkillEvidence[]): boolean {
	return pageSections.filter(hasNamedRelease).length > pageSections.length / 2
}
