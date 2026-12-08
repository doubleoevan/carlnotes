import { authClient } from "@carlnotes/client/authClient"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { TopicEditorChoice, type TopicEditorChoiceElements } from "@carlnotes/core/components/TopicEditorChoice"
import { canSessionCreateInspection } from "@carlnotes/core/lib/newInspection"
import { cn } from "@carlnotes/nightshift/classNames"
import { NOTE_TEXT_CLASS } from "@carlnotes/nightshift/noteText"
import { useNavigate } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { type ComponentProps, type ReactNode, useEffect, useState } from "react"
import { CoffeeCup } from "@/components/branding/CoffeeCup"
import { WordByWordText } from "@/components/common/WordByWordText"
import { InspectionIcon } from "@/components/inspection/inspectionIcon"
import { openInspectionUpsell } from "@/components/inspection/inspectionUpsell"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { toSignupNavigation } from "@/components/session/signupPrompts"
import { lazyDialog } from "@/lib/lazyDialog"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/lib/styleClasses"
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
	onClose,
}: {
	topicId?: string
	// the team a new topic starts on, handed to the new-topic chat when carl is chosen
	initialTeam?: TopicDraftTeam
	onChooseTopicForm: () => void
	onChooseInspection?: () => void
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
	InspectionButton: ({ label, ownRowLabel, onPress }) => (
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

/**
 * The New Topic button's dialogs: the choice first, then the create form or the new inspection dialog when the user
 * picks one. Every user sees the inspection choice, and one whose plan has no inspections goes to the plans page with a
 * toast that inspections come with the Enterprise plan.
 */
export function NewTopicDialog({
	initialTeam,
	onClose,
	onTopicSaved,
}: Pick<ComponentProps<typeof EditTopicModal>, "initialTeam" | "onClose"> & {
	onTopicSaved: (topicId: string) => Promise<void>
}) {
	// the router, the session, and the dialog chosen
	const navigate = useNavigate()
	const { data: session } = authClient().useSession()
	const [chosenDialog, setChosenDialog] = useState<"form" | "inspection" | null>(null)

	// the inspection choice opens its dialog, or the Enterprise upsell for a plan without inspections
	const handleChooseInspection = (): void => {
		if (canSessionCreateInspection(session?.user)) {
			setChosenDialog("inspection")
			return
		}
		onClose()
		openInspectionUpsell(navigate)
	}
	if (chosenDialog === "form") {
		return <EditTopicModal initialTeam={initialTeam} onClose={onClose} onTopicSaved={onTopicSaved} />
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
			onChooseTopicForm={() => setChosenDialog("form")}
			onChooseInspection={handleChooseInspection}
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
