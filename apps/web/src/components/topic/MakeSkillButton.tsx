// the web's button that makes the Skill of a Finding's package
import {
	type MakeSkillButtonElements,
	type MakeSkillButtonProps,
	MakeSkillButton as SharedMakeSkillButton,
} from "@carlnotes/core/components/MakeSkillButton"
import { useNavigate } from "@tanstack/react-router"
import { ConfirmDialog } from "@/components/common/pageDialogs"
import { Button } from "@/components/primitives/button"
import { EditTopicModal } from "./TopicEditorChoiceDialog"
import { TOPIC_KIND_ICONS } from "./topicKindIcons"

const MAKE_SKILL_BUTTON_ELEMENTS: MakeSkillButtonElements = {
	ActionButton: ({ label, icon, isDisabled, onPress }) => {
		const ActionIcon = TOPIC_KIND_ICONS[icon]
		return (
			<Button variant="outline" size="sm" disabled={isDisabled} onClick={onPress}>
				<ActionIcon />
				{label}
			</Button>
		)
	},
	Confirm: ConfirmDialog,
	SkillForm: ({ incompleteSkill, onClose, onSkillSaved }) => (
		<EditTopicModal
			isNewSkill
			incompleteSkill={incompleteSkill}
			initialTeam={incompleteSkill.skillDraft.team}
			onClose={onClose}
			onTopicSaved={onSkillSaved}
		/>
	),
}

/**
 * Makes the Skill of a Finding's package after a confirmation and opens the Skill's page, or opens the Skill form if a
 * value is missing.
 */
export function MakeSkillButton(props: Pick<MakeSkillButtonProps, "findingId" | "findingTitle">) {
	const navigate = useNavigate()
	return (
		<SharedMakeSkillButton
			{...props}
			onOpenSkill={(topicId) => void navigate({ to: "/topics/$topicId", params: { topicId } })}
			elements={MAKE_SKILL_BUTTON_ELEMENTS}
		/>
	)
}
