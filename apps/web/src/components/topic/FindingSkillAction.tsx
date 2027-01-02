// the web's link to the Skill of a Finding's package, or an admin's button that makes the Skill
import {
	type FindingSkillActionElements,
	type FindingSkillActionProps,
	hasFindingSkillAction,
	FindingSkillAction as SharedFindingSkillAction,
} from "@carlnotes/core/components/FindingSkillAction"
import { LaunchLink } from "@/components/common/LaunchLink"
import { MakeSkillButton } from "./MakeSkillButton"

const FINDING_SKILL_ACTION_ELEMENTS: FindingSkillActionElements = {
	SkillLink: ({ label, path }) => <LaunchLink label={label} href={path} />,
	MakeSkillButton,
}

/**
 * Links the Skill of a Finding's package, or offers an admin to make it. It draws nothing for any other Finding.
 */
export function FindingSkillAction({ finding, className }: FindingSkillActionProps & { className?: string }) {
	if (!hasFindingSkillAction(finding)) {
		return null
	}
	return (
		// a click here, or in the dialogs that the button opens, does not open the Finding's popup
		// biome-ignore lint/a11y/useKeyWithClickEvents: the wrapper handles no action
		// biome-ignore lint/a11y/noStaticElementInteractions: the link, the button and the dialogs hold the semantics
		<div className={className} onClick={(event) => event.stopPropagation()}>
			<SharedFindingSkillAction finding={finding} elements={FINDING_SKILL_ACTION_ELEMENTS} />
		</div>
	)
}
