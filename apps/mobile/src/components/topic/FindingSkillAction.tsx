// the app's link to the Skill of a Finding's package, or an admin's button that makes the Skill
import {
	type FindingSkillActionElements,
	type FindingSkillActionProps,
	hasFindingSkillAction,
	FindingSkillAction as SharedFindingSkillAction,
} from "@carlnotes/core/components/FindingSkillAction"
import { View } from "react-native"
import { LaunchLink } from "@/components/common/LaunchLink"
import { MakeSkillButton } from "./MakeSkillButton"

const FINDING_SKILL_ACTION_ELEMENTS: FindingSkillActionElements = {
	SkillLink: ({ label, path, onOpen }) => <LaunchLink label={label} href={path} onPress={onOpen} />,
	MakeSkillButton,
}

/**
 * Links the Skill of a Finding's package, or shows an admin the button that makes the Skill.
 * Returns null for any other Finding.
 */
export function FindingSkillAction({ className, ...props }: FindingSkillActionProps & { className?: string }) {
	return hasFindingSkillAction(props.finding) ? (
		<View className={className}>
			<SharedFindingSkillAction {...props} elements={FINDING_SKILL_ACTION_ELEMENTS} />
		</View>
	) : null
}
