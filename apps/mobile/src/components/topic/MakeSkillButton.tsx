// the app's button that makes the Skill of a Finding's package
import {
	type MakeSkillButtonElements,
	type MakeSkillButtonProps,
	MakeSkillButton as SharedMakeSkillButton,
} from "@carlnotes/core/components/MakeSkillButton"
import { router } from "expo-router"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { EditTopicModal } from "./EditTopicModal"
import { TOPIC_KIND_ICONS } from "./topicKindIcons"

const MAKE_SKILL_BUTTON_ELEMENTS: MakeSkillButtonElements = {
	ActionButton: ({ label, icon, isDisabled, onPress }) => (
		<Button variant="outline" size="sm" accessibilityLabel={label} disabled={isDisabled} onPress={onPress}>
			<Icon as={TOPIC_KIND_ICONS[icon]} className="size-4" />
			<Text>{label}</Text>
		</Button>
	),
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
 * Makes the Skill of a Finding's package after a confirmation, and opens the Skill's page.
 * If a value is missing, the Skill form opens instead.
 */
export function MakeSkillButton({
	onOpen,
	...props
}: Pick<MakeSkillButtonProps, "findingId" | "findingTitle"> & {
	// closes the Finding's sheet before the Skill opens. a row has no sheet
	onOpen?: () => void
}) {
	return (
		<SharedMakeSkillButton
			{...props}
			onOpenSkill={(topicId) => {
				onOpen?.()
				router.push(`/topics/${topicId}`)
			}}
			elements={MAKE_SKILL_BUTTON_ELEMENTS}
		/>
	)
}
