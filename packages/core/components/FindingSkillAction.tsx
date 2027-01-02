// the Skill of a Finding's package: a link to its page, or an admin's button that makes it
import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { ComponentType } from "react"
import type { MakeSkillButtonProps } from "./MakeSkillButton"

export type FindingSkillActionProps = {
	finding: Pick<TopicFinding, "findingId" | "title" | "url" | "skill" | "canMakeSkill">
	// closes the sheet around the finding as the Skill opens
	onOpen?: () => void
}

// each app's link and button. the link shows the launch icon after its label
export type FindingSkillActionElements = {
	SkillLink: ComponentType<{ label: string; path: string; onOpen?: () => void }>
	MakeSkillButton: ComponentType<Pick<MakeSkillButtonProps, "findingId" | "findingTitle"> & { onOpen?: () => void }>
}

/**
 * Returns whether a Finding shows its package's Skill, or the button that makes the Skill.
 */
export function hasFindingSkillAction({
	skill,
	canMakeSkill,
}: Pick<FindingSkillActionProps["finding"], "skill" | "canMakeSkill">): boolean {
	return Boolean(skill || canMakeSkill)
}

/**
 * Links to the Skill of a Finding's package. If the package has no Skill, an admin gets the button that makes one.
 */
export function FindingSkillAction({
	finding: { findingId, title, url, skill, canMakeSkill },
	onOpen,
	elements: { SkillLink, MakeSkillButton },
}: FindingSkillActionProps & { elements: FindingSkillActionElements }) {
	if (skill) {
		return <SkillLink label="View Skill" path={toTopicPath(skill)} onOpen={onOpen} />
	}
	return canMakeSkill ? <MakeSkillButton findingId={findingId} findingTitle={title ?? url} onOpen={onOpen} /> : null
}
