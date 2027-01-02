// the web's dialog that offers an admin's Inspections to another person
import { authClient } from "@carlnotes/client/authClient"
import {
	TopicTransferDialog as SharedTopicTransferDialog,
	type TopicTransferDialogElements,
} from "@carlnotes/core/components/TopicTransferDialog"
import { useTopicTransfer } from "@carlnotes/core/hooks/useTopicTransfer"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { FieldLabel } from "@/components/common/FieldLabel"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { UserSearchMenu } from "@/components/common/UserSearchMenu"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "@/components/inspection/NewInspectionDialog"

/**
 * Offers the Inspections of a Topic's repository to one person, or shows the open offer with a Withdraw button.
 */
export function TopicTransferDialog({ topicId, onClose }: { topicId: string; onClose: () => void }) {
	const { data: session } = authClient().useSession()
	const topicTransferState = useTopicTransfer(topicId)
	return session ? (
		<SharedTopicTransferDialog
			topicId={topicId}
			signedInUserId={session.user.id}
			topicTransferState={topicTransferState}
			onClose={onClose}
			elements={TOPIC_TRANSFER_DIALOG_ELEMENTS}
		/>
	) : null
}

// the new inspection dialog's frame, lines and buttons, and a switch with its label for each Inspection
const TOPIC_TRANSFER_DIALOG_ELEMENTS: TopicTransferDialogElements = {
	Frame: NEW_INSPECTION_DIALOG_ELEMENTS.Frame,
	Line: NEW_INSPECTION_DIALOG_ELEMENTS.Line,
	Button: NEW_INSPECTION_DIALOG_ELEMENTS.Button,
	Actions: NEW_INSPECTION_DIALOG_ELEMENTS.Actions,
	UserSearchMenu,
	Field: ({ label, children }) => (
		<div>
			<FieldLabel>{label}</FieldLabel>
			<div className="flex flex-col gap-2">{children}</div>
		</div>
	),
	InspectionSwitch: ({ label, detail, isPicked, isDisabled, onToggle }) => (
		<div>
			<LabeledSwitch label={label} isChecked={isPicked} isDisabled={isDisabled} onChange={onToggle} />
			{detail && <p className="text-muted-foreground pl-10 text-sm">{detail}</p>}
		</div>
	),
	Lines: ({ children }) => <div className="flex flex-col gap-1">{children}</div>,
	Loading: () => <CoffeeLoading className="min-h-24" />,
}
