import type { ComponentType, ReactNode } from "react"
import { NEW_INSPECTION_COPY } from "../lib/newInspection"
import { visitAction } from "../lib/visitActions"

// the choice's words: making a new topic, or editing the one open
const TOPIC_EDITOR_CHOICE_COPY = {
	new: { title: "New topic", description: "Let's get started", chatLabel: "Build with Carl" },
	edit: { title: "Edit topic", description: "Let's get to work", chatLabel: "Edit with Carl" },
	formLabel: "Do it myself",
}

// each app's frame, the row the choices share, and the buttons
export type TopicEditorChoiceElements = {
	Frame: ComponentType<{
		title: string
		description: string
		wordIntervalMs?: number
		initialDelayMs?: number
		onClose: () => void
		children: ReactNode
	}>
	ChoiceRow: ComponentType<{ children: ReactNode }>
	FormButton: ComponentType<{ label: string; onPress: () => void }>
	ChatButton: ComponentType<{ label: string; onPress: () => void }>
	// the inspection button's label in the shared row, and its full name if the button has a row of its own
	InspectionButton: ComponentType<{
		label: string
		ownRowLabel: string
		onPress: () => void
		onSkill?: () => void
		skillLabel: string
	}>
}

/**
 * The choice between the topic form and Carl, for a new topic or the one being edited, and for a new topic the third
 * choice Inspection first in the same row if the app gives onChooseInspection. The app frames it under its description
 * and opens whichever was chosen.
 */
export function TopicEditorChoice({
	isEditingTopic,
	onChooseTopicForm,
	onChooseChat,
	onChooseInspection,
	onChooseSkill,
	onClose,
	elements: { Frame, ChoiceRow, FormButton, ChatButton, InspectionButton },
}: {
	isEditingTopic: boolean
	onChooseTopicForm: () => void
	onChooseChat: () => void
	onChooseInspection?: () => void
	onChooseSkill?: () => void
	onClose: () => void
	elements: TopicEditorChoiceElements
}) {
	const copy = isEditingTopic ? TOPIC_EDITOR_CHOICE_COPY.edit : TOPIC_EDITOR_CHOICE_COPY.new
	return (
		<Frame
			title={copy.title}
			description={copy.description}
			wordIntervalMs={isEditingTopic ? undefined : 375}
			initialDelayMs={isEditingTopic ? undefined : 400}
			onClose={onClose}
		>
			{/* the inspection choice, the form, and Carl share one row, Carl last */}
			<ChoiceRow>
				{!isEditingTopic && onChooseInspection && (
					<InspectionButton
						label={NEW_INSPECTION_COPY.choiceLabel}
						ownRowLabel={NEW_INSPECTION_COPY.title}
						onPress={onChooseInspection}
						onSkill={
							onChooseSkill
								? () => {
										visitAction("visit_skill_action", { action: "create" })
										onChooseSkill()
									}
								: undefined
						}
						skillLabel="Skill"
					/>
				)}
				<FormButton label={TOPIC_EDITOR_CHOICE_COPY.formLabel} onPress={onChooseTopicForm} />
				<ChatButton label={copy.chatLabel} onPress={onChooseChat} />
			</ChoiceRow>
		</Frame>
	)
}
