import { authClient } from "@carlnotes/client/authClient"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { TopicEditorChoice, type TopicEditorChoiceElements } from "@carlnotes/core/components/TopicEditorChoice"
import { useNewTopicChoice } from "@carlnotes/core/hooks/useNewTopicChoice"
import { cn } from "@carlnotes/nightshift/classNames"
import { NOTE_TEXT_CLASS } from "@carlnotes/nightshift/noteText"
import { useNavigate } from "@tanstack/react-router"
import { ChevronDown, Package, Plus } from "lucide-react"
import { type ComponentProps, type ReactNode, useEffect, useState } from "react"
import { CoffeeCup } from "@/components/branding/CoffeeCup"
import { WordByWordText } from "@/components/common/WordByWordText"
import { InspectionIcon } from "@/components/inspection/inspectionIcon"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { toSignupNavigation } from "@/components/session/signupPrompts"
import { lazyDialog } from "@/lib/lazyDialog"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS, MENU_OPTION_CLASS } from "@/lib/styleClasses"
import { isWideScreen } from "@/lib/utils"
import { openNewTopicChat, setChatId, setChatPanelState, startEditingTopic } from "@/stores/chatPanelStore"

// Load repository controls only after the reader chooses Inspection.
const { Dialog: NewInspectionDialog } = lazyDialog(
	async () => (await import("@/components/inspection/NewInspectionDialog")).NewInspectionDialog,
)

export const { Dialog: EditTopicModal, preload: preloadEditTopicModal } = lazyDialog(
	async () => (await import("./EditTopicModal")).EditTopicModal,
)

/**
 * The dialog that asks whether to use the form or Carl, editing the topic whose id it has or making a new one without.
 */
export function TopicEditorChoiceDialog({
	topicId,
	initialTeam,
	onChooseTopicForm,
	onChooseInspection,
	onChooseSkill,
	onClose,
}: {
	topicId?: string
	// the team a new topic starts on, handed to the new-topic chat when carl is chosen
	initialTeam?: TopicDraftTeam
	onChooseTopicForm: () => void
	onChooseInspection?: () => void
	onChooseSkill?: () => void
	onClose: () => void
}) {
	useEffect(preloadEditTopicModal, [])
	const isEditingTopic = topicId !== undefined
	// the chat choice opens the panel on the chat and closes the dialog
	const handleChooseChat = (): void => {
		if (topicId === undefined) {
			openNewTopicChat(initialTeam)
		} else {
			// open the private conversation and mark its topic as being edited
			setChatId({ kind: "private", topicId })
			startEditingTopic(topicId)
			setChatPanelState(isWideScreen() ? "open" : "enlarged")
		}
		onClose()
	}
	return (
		<TopicEditorChoice
			isEditingTopic={isEditingTopic}
			onChooseTopicForm={onChooseTopicForm}
			onChooseChat={handleChooseChat}
			onChooseInspection={onChooseInspection}
			onChooseSkill={onChooseSkill}
			onClose={onClose}
			elements={TOPIC_EDITOR_CHOICE_ELEMENTS}
		/>
	)
}

// the browser dialog, its outlined inspection and form buttons, and the chat button with Carl's cup. the description,
// in the Brews News recap's note style and written out a word at a time as the recap is, sits above the buttons, which share one row above a phone's width, the inspection button at the left. on a phone
// each button has its own row, and the inspection button shows its full name
const TOPIC_EDITOR_CHOICE_ELEMENTS: TopicEditorChoiceElements = {
	Frame: ({ title, description, wordIntervalMs, initialDelayMs, onClose, children }) => (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="sm:max-w-lg">
				<DialogTitle>{title}</DialogTitle>
				<DialogDescription className={cn("text-foreground text-base antialiased", NOTE_TEXT_CLASS)}>
					<WordByWordText isInline wordIntervalMs={wordIntervalMs} initialDelayMs={initialDelayMs}>
						{description}
					</WordByWordText>
				</DialogDescription>
				{children}
			</DialogContent>
		</Dialog>
	),
	ChoiceRow: ({ children }) => <DialogFooter className="flex-col-reverse sm:flex-row">{children}</DialogFooter>,
	FormButton: ({ label, onPress }) => (
		<Button variant="outline" onClick={onPress}>
			{label}
		</Button>
	),
	InspectionButton: ({ label, ownRowLabel, onPress, onSkill, skillLabel }) =>
		onSkill ? (
			<Popover>
				<PopoverTrigger asChild>
					<Button variant="outline" className="sm:mr-auto sm:gap-1 sm:has-[>svg]:px-1.5">
						<InspectionIcon className="size-5 w-7.5" />
						<span className="sm:hidden">{ownRowLabel}</span>
						<span className="max-sm:hidden">{label}</span>
						<ChevronDown className="size-4 sm:size-3" />
					</Button>
				</PopoverTrigger>
				<PopoverContent align="start" bodyClassName="p-1">
					<button type="button" className={MENU_OPTION_CLASS} onClick={onPress}>
						<InspectionIcon className="size-4" />
						{label}
					</button>
					<button type="button" className={MENU_OPTION_CLASS} onClick={onSkill}>
						<Package className="size-4" />
						{skillLabel}
					</button>
				</PopoverContent>
			</Popover>
		) : (
			<Button variant="outline" className="sm:mr-auto" onClick={onPress}>
				<InspectionIcon className="size-5 w-7.5" />
				<span className="sm:hidden">{ownRowLabel}</span>
				<span className="max-sm:hidden">{label}</span>
			</Button>
		),
	ChatButton: ({ label, onPress }) => (
		<Button onClick={onPress}>
			<CoffeeCup className="size-6" />
			{label}
		</Button>
	),
}

/** Choose a topic or set up an inspection before checking the plan at confirmation. */
export function NewTopicDialog({
	initialTeam,
	onClose,
	onTopicSaved,
}: Pick<ComponentProps<typeof EditTopicModal>, "initialTeam" | "onClose"> & {
	onTopicSaved: (topicId: string) => Promise<void>
}) {
	const { chosenDialog, onChooseInspection, onChooseTopicForm, onChooseSkill } = useNewTopicChoice()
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
	return (
		<TopicEditorChoiceDialog
			initialTeam={initialTeam}
			onChooseTopicForm={onChooseTopicForm}
			onChooseInspection={onChooseInspection}
			onChooseSkill={onChooseSkill}
			onClose={onClose}
		/>
	)
}

/**
 * Returns the new topic dialog and the call that opens the dialog.
 */
export function useNewTopicDialog(
	onTopicCreated?: () => void,
	signupReturnPath?: string,
): {
	openNewTopicDialog: () => void
	newTopicDialog: ReactNode
} {
	// the router, the session, and whether the dialog is open
	const navigate = useNavigate()
	const { data: session } = authClient().useSession()
	const [isNewTopicDialogOpen, setIsNewTopicDialogOpen] = useState(false)

	// open the dialog for a signed-in user, and send a visitor to sign up first
	const openNewTopicDialog = (): void => {
		if (session) {
			setIsNewTopicDialogOpen(true)
			return
		}
		void navigate(toSignupNavigation("new-topic", signupReturnPath))
	}

	// a created topic closes the dialog, opens the topic's page, and runs onTopicCreated
	const handleTopicCreated = async (topicId: string): Promise<void> => {
		setIsNewTopicDialogOpen(false)
		void navigate({ to: "/topics/$topicId", params: { topicId } })
		onTopicCreated?.()
	}

	// the dialog mounts only while open. its form starts empty each time
	const newTopicDialog = isNewTopicDialogOpen ? (
		<NewTopicDialog onClose={() => setIsNewTopicDialogOpen(false)} onTopicSaved={handleTopicCreated} />
	) : null
	return { openNewTopicDialog, newTopicDialog }
}

/**
 * The New Topic button with its plus icon, a page's one highlighted button, which calls onNewTopic.
 */
export function NewTopicButton({ onNewTopic }: { onNewTopic: () => void }) {
	return (
		<Button
			data-prefetch-topic-feed=""
			onMouseEnter={preloadEditTopicModal}
			onFocus={preloadEditTopicModal}
			onTouchStart={preloadEditTopicModal}
			className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
			onClick={onNewTopic}
		>
			<Plus className="size-4" />
			New Topic
		</Button>
	)
}
