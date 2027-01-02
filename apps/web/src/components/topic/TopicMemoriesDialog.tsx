import { authClient } from "@carlnotes/client/authClient"
import { JOURNAL_COPY, type JournalCopy } from "@carlnotes/contracts/journalCopy"
import {
	TopicMemoriesDialog as SharedTopicMemoriesDialog,
	toTopicMemoriesTitle,
} from "@carlnotes/core/components/TopicMemoriesDialog"
import { cn } from "@carlnotes/nightshift/classNames"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { POPOVER_HEADING_CLASS } from "@/lib/styleClasses"
import { TopicMemoriesTitle } from "./TopicMemoriesTitle"
import { topicMemoriesDialogElements } from "./topicMemoriesDialogElements"

/** Opens the Journal at its current account and returns focus to the trigger when closed. */
export function TopicMemoriesDialog({
	topicId,
	topicMemoryCount,
	canRateTopicMemories,
	copy = JOURNAL_COPY,
	onTopicMemoryRemoved,
	onClose,
	onReturnFocus,
}: {
	topicId: string
	topicMemoryCount?: number
	canRateTopicMemories?: boolean
	copy?: JournalCopy
	onTopicMemoryRemoved?: () => void
	onClose: () => void
	onReturnFocus: () => void
}) {
	const { data: session } = authClient().useSession()
	const userId = session?.user.id ?? null
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) {
					onClose()
				}
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				className="gap-0 pt-4 [&>[data-slot=dialog-close]]:top-1 [&>[data-slot=dialog-close]]:right-1"
				onCloseAutoFocus={(event) => {
					event.preventDefault()
					onReturnFocus()
				}}
			>
				<DialogTitle className={cn(POPOVER_HEADING_CLASS, "pl-8 leading-7")}>
					<TopicMemoriesTitle journalTitle={toTopicMemoriesTitle(topicMemoryCount, copy)} titleIcon={copy.titleIcon} />
				</DialogTitle>
				<div className="grid gap-4">
					<SharedTopicMemoriesDialog
						key={`${topicId}:${userId ?? ""}`}
						topicId={topicId}
						userId={userId}
						elements={topicMemoriesDialogElements}
						canRateTopicMemories={canRateTopicMemories}
						onTopicMemoryRemoved={onTopicMemoryRemoved}
						copy={copy}
					/>
				</div>
			</DialogContent>
		</Dialog>
	)
}
