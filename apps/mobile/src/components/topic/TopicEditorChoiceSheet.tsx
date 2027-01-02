import { showClientError } from "@carlnotes/client/apiClient"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import {
	TopicEditorChoice,
	type TopicEditorChoiceElements,
	type TopicEditorChoiceHandlers,
} from "@carlnotes/core/components/TopicEditorChoice"
import { useEditableTopic } from "@carlnotes/core/hooks/useEditorPage"
import { useNewTopicChoice } from "@carlnotes/core/hooks/useNewTopicChoice"
import { REQUEST_FAILED_TEXT } from "@carlnotes/core/lib/sessionCopy"
import { cn } from "@carlnotes/nightshift/classNames"
import { NOTE_TEXT_CLASS } from "@carlnotes/nightshift/noteText"
import { router } from "expo-router"
import { type ComponentProps, useState } from "react"
import { View } from "react-native"
import { CoffeeCup } from "@/components/branding/CoffeeCup"
import { toEditTopicChatHref, toNewTopicChatHref } from "@/components/chat/chatNavigation"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Sheet } from "@/components/common/Sheet"
import { WordByWordText } from "@/components/common/WordByWordText"
import { InspectionIcon } from "@/components/inspection/inspectionIcon"
import { NewInspectionDialog } from "@/components/inspection/NewInspectionDialog"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { EditTopicModal } from "./EditTopicModal"
import { TOPIC_KIND_ICONS } from "./topicKindIcons"

/**
 * The sheet that asks whether to use the form or Carl, editing the topic whose id it has or making a new one without.
 */
export function TopicEditorChoiceSheet({
	topicId,
	initialTeam,
	onClose,
	...choiceHandlers
}: TopicEditorChoiceHandlers & {
	topicId?: string
	// the team a new topic starts on, given to the new-topic chat when Carl is chosen
	initialTeam?: TopicDraftTeam
	onClose: () => void
}) {
	// the chat choice closes the sheet and opens the new-topic chat, or the topic's private chat to edit it
	const handleChooseChat = (): void => {
		onClose()
		router.push(topicId === undefined ? toNewTopicChatHref(initialTeam) : toEditTopicChatHref(topicId))
	}
	return (
		<TopicEditorChoice
			{...choiceHandlers}
			isEditingTopic={topicId !== undefined}
			onChooseChat={handleChooseChat}
			onClose={onClose}
			elements={TOPIC_EDITOR_CHOICE_ELEMENTS}
		/>
	)
}

/** Every signed-in user can set up an inspection before confirming the cost. */
export function NewTopicDialog({
	initialTeam,
	onClose,
	onTopicSaved,
}: Pick<ComponentProps<typeof EditTopicModal>, "onClose"> & {
	initialTeam?: TopicDraftTeam
	onTopicSaved: (topicId: string) => void | Promise<void>
}) {
	const { chosenDialog, ...newTopicChoice } = useNewTopicChoice({ initialTeam, onTopicSaved, onClose })
	if (chosenDialog === "form" || chosenDialog === "skill") {
		return (
			<EditTopicModal
				isNewSkill={chosenDialog === "skill"}
				initialTeam={initialTeam}
				onClose={onClose}
				onTopicSaved={onTopicSaved}
			/>
		)
	}
	if (chosenDialog === "inspection") {
		return (
			<NewInspectionDialog
				initialTeam={initialTeam}
				onClose={onClose}
				onCreated={(topicId) => void onTopicSaved(topicId)}
			/>
		)
	}
	return <TopicEditorChoiceSheet initialTeam={initialTeam} {...newTopicChoice} onClose={onClose} />
}

/**
 * Opens the form of a Skill, the Releases Topic or an Inspection directly.
 * An ordinary Topic also offers editing through chat.
 */
export function EditTopicDialog({
	topic,
	onClose,
	onTopicSaved,
	onTopicImageChanged,
}: Required<Pick<ComponentProps<typeof EditTopicModal>, "topic" | "onClose" | "onTopicSaved">> &
	Pick<ComponentProps<typeof EditTopicModal>, "onTopicImageChanged">) {
	const [isFormChosen, setIsFormChosen] = useState(false)
	// Wait for the full list before editing to avoid revoking unseen invites.
	const isEditing = isFormChosen || toTopicKindDefinition(topic).shouldOpenEditFormDirectly
	const editableTopic = useEditableTopic(topic, isEditing, () => {
		showClientError(REQUEST_FAILED_TEXT)
		onClose()
	})
	if (isEditing) {
		if (!editableTopic) {
			return null
		}
		return (
			<EditTopicModal
				topic={editableTopic}
				onClose={onClose}
				onTopicSaved={onTopicSaved}
				onTopicImageChanged={onTopicImageChanged}
			/>
		)
	}
	return <TopicEditorChoiceSheet topicId={topic.id} onChooseTopicForm={() => setIsFormChosen(true)} onClose={onClose} />
}

// the bottom sheet in place of the web's dialog, with Carl's choice on top as on a phone's web page, each button in its
// own row and the inspection button with its full name. the description is in the Brews News recap's note style,
// written out a word at a time as the recap is
const TOPIC_EDITOR_CHOICE_ELEMENTS: TopicEditorChoiceElements = {
	Frame: ({ title, description, wordIntervalMs, initialDelayMs, onClose, children }) => (
		<Sheet title={title} onClose={onClose}>
			<Text accessibilityLabel={description} className={cn(NOTE_TEXT_CLASS, "font-normal")}>
				<WordByWordText isInline wordIntervalMs={wordIntervalMs} initialDelayMs={initialDelayMs}>
					{description}
				</WordByWordText>
			</Text>
			<View className="mt-4 gap-2">{children}</View>
		</Sheet>
	),
	ChoiceRow: ({ children }) => <View className="flex-col-reverse gap-2">{children}</View>,
	FormButton: ({ label, onPress }) => (
		<Button variant="outline" accessibilityLabel={label} onPress={onPress}>
			<Text>{label}</Text>
		</Button>
	),
	InspectionButton: ({ ownRowLabel, onPress, topicKindOptions }) =>
		topicKindOptions ? (
			<ChoiceSelect
				label={ownRowLabel}
				value=""
				actionLabel={
					<>
						<Icon as={InspectionIcon} className="size-5 w-7.5" />
						<Text>{ownRowLabel}</Text>
					</>
				}
				options={topicKindOptions.map(({ label, icon, isDisabled }) => ({
					value: label,
					label,
					icon: <Icon as={TOPIC_KIND_ICONS[icon]} className="size-4" />,
					isDisabled,
				}))}
				onChange={(chosenLabel) =>
					topicKindOptions.find((topicKindOption) => topicKindOption.label === chosenLabel)?.onPress()
				}
			/>
		) : (
			<Button variant="outline" accessibilityLabel={ownRowLabel} onPress={onPress}>
				<Icon as={InspectionIcon} className="size-5 w-7.5" />
				<Text>{ownRowLabel}</Text>
			</Button>
		),
	ChatButton: ({ label, onPress }) => (
		<Button accessibilityLabel={label} onPress={onPress}>
			<CoffeeCup size={24} />
			<Text>{label}</Text>
		</Button>
	),
}
