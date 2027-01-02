// finds the release that a guide section is about
import { skillWriterText } from "./proposeSkillEntries"
import { skillReleaseBounds } from "./skillEntryFromProposal"
import type { SkillEvidence } from "./skillGuideSources"

/**
 * Returns the release that made the changes of a guide section, or undefined if the section names no release.
 */
export function findSectionRelease(guideSection: SkillEvidence): string | undefined {
	return skillReleaseBounds({ ...guideSection, text: skillWriterText(guideSection.text) })?.changedAt
}
