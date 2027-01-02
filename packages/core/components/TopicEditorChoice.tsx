import { TOPIC_KIND_DEFINITIONS, type TopicKindIcon } from "@carlnotes/contracts/topicKinds"
import type { ComponentType, ReactNode } from "react"
import { NEW_INSPECTION_COPY } from "../lib/newInspection"
import { visitAction } from "../lib/visitActions"

// the choice's words: making a new topic, or editing the one open
const TOPIC_EDITOR_CHOICE_COPY = {
	new: { title: "New topic", description: "Let's get started", chatLabel: "Build with Carl" },
	edit: { title: "Edit topic", description: "Let's get to work", chatLabel: "Edit with Carl" },
	formLabel: "Do it myself",
}

// a Topic kind in the admin's menu. isDisabled is true while a Topic of this kind is being created
export type TopicKindOption = { label: string; icon: TopicKindIcon; isDisabled?: boolean; onPress: () => void }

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
	// topicKindOptions is the menu that an admin's button opens, or null for every other user
	InspectionButton: ComponentType<{
		label: string
		ownRowLabel: string
		onPress: () => void
		topicKindOptions: TopicKindOption[] | null
	}>
}

// what a press on each choice does. an admin alone gets onChooseSkill and onChooseReleasesTopic
export type TopicEditorChoiceHandlers = {
	onChooseTopicForm: () => void
	onChooseInspection?: () => void
	onChooseSkill?: () => void
	onChooseReleasesTopic?: () => void
	isCreatingReleasesTopic?: boolean
}

/**
 * Shows the choice between the topic form and Carl, and before these two an Inspection button for a new Topic.
 * An admin's Inspection button opens a menu with Inspection, Skill, and Releases while there is no Releases Topic.
 */
export function TopicEditorChoice({
	isEditingTopic,
	onChooseTopicForm,
	onChooseChat,
	onChooseInspection,
	onChooseSkill,
	onChooseReleasesTopic,
	isCreatingReleasesTopic,
	onClose,
	elements: { Frame, ChoiceRow, FormButton, ChatButton, InspectionButton },
}: TopicEditorChoiceHandlers & {
	isEditingTopic: boolean
	onChooseChat: () => void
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
						topicKindOptions={
							onChooseSkill
								? toTopicKindOptions({
										onChooseInspection,
										onChooseSkill,
										onChooseReleasesTopic,
										isCreatingReleasesTopic,
									})
								: null
						}
					/>
				)}
				<FormButton label={TOPIC_EDITOR_CHOICE_COPY.formLabel} onPress={onChooseTopicForm} />
				<ChatButton label={copy.chatLabel} onPress={onChooseChat} />
			</ChoiceRow>
		</Frame>
	)
}

// returns the options of the admin's menu. Releases is an option only if onChooseReleasesTopic is set
function toTopicKindOptions({
	onChooseInspection,
	onChooseSkill,
	onChooseReleasesTopic,
	isCreatingReleasesTopic,
}: {
	onChooseInspection: () => void
	onChooseSkill: () => void
	onChooseReleasesTopic?: () => void
	isCreatingReleasesTopic?: boolean
}): TopicKindOption[] {
	const {
		inspection: inspectionDefinition,
		skill: skillDefinition,
		releases: releasesTopicDefinition,
	} = TOPIC_KIND_DEFINITIONS
	const handleChooseSkill = (): void => {
		visitAction("visit_skill_action", { action: "create" })
		onChooseSkill()
	}
	const topicKindOptions: TopicKindOption[] = [
		{
			label: inspectionDefinition.topicKindLabel,
			icon: inspectionDefinition.topicKindIcon,
			onPress: onChooseInspection,
		},
		{ label: skillDefinition.topicKindLabel, icon: skillDefinition.topicKindIcon, onPress: handleChooseSkill },
	]
	if (onChooseReleasesTopic) {
		topicKindOptions.push({
			label: releasesTopicDefinition.topicKindLabel,
			icon: releasesTopicDefinition.topicKindIcon,
			isDisabled: isCreatingReleasesTopic,
			onPress: onChooseReleasesTopic,
		})
	}
	return topicKindOptions
}
