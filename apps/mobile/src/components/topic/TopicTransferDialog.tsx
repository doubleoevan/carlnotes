// the app's sheet that offers an admin's Inspections to another person
import { authClient } from "@carlnotes/client/authClient"
import {
	TopicTransferDialog as SharedTopicTransferDialog,
	type TopicTransferDialogElements,
} from "@carlnotes/core/components/TopicTransferDialog"
import { useTopicTransfer } from "@carlnotes/core/hooks/useTopicTransfer"
import { View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { UserSearchMenu } from "@/components/common/UserSearchMenu"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "@/components/inspection/NewInspectionDialog"
import { Text } from "@/components/primitives/text"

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

// the new inspection sheet's frame, lines and buttons, and a switch with its label for each Inspection
export const TOPIC_TRANSFER_DIALOG_ELEMENTS: TopicTransferDialogElements = {
	Frame: NEW_INSPECTION_DIALOG_ELEMENTS.Frame,
	Line: NEW_INSPECTION_DIALOG_ELEMENTS.Line,
	Button: NEW_INSPECTION_DIALOG_ELEMENTS.Button,
	Actions: NEW_INSPECTION_DIALOG_ELEMENTS.Actions,
	UserSearchMenu,
	Field: ({ label, children }) => (
		<View className="gap-2">
			<Text className="text-sm font-medium">{label}</Text>
			{children}
		</View>
	),
	InspectionSwitch: ({ label, detail, isPicked, isDisabled, onToggle }) => (
		<LabeledSwitch label={label} detail={detail} isChecked={isPicked} isDisabled={isDisabled} onChange={onToggle} />
	),
	Lines: ({ children }) => <View className="gap-1">{children}</View>,
	Loading: () => <CoffeeLoading className="min-h-24" />,
}
