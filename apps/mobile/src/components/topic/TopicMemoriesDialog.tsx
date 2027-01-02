import { authClient } from "@carlnotes/client/authClient"
import { JOURNAL_COPY, type JournalCopy } from "@carlnotes/contracts/journalCopy"
import {
	TopicMemoriesDialog as SharedTopicMemoriesDialog,
	toScanHistoryCounts,
	toTopicMemoriesTitle,
} from "@carlnotes/core/components/TopicMemoriesDialog"
import type { TopicMemoriesClient } from "@carlnotes/core/hooks/useTopicMemories"
import { type ComponentRef, useRef, useState } from "react"
import { type Pressable, View } from "react-native"
import { Sheet } from "@/components/common/Sheet"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { PLAIN_PAGE_BUTTON_CLASS, PLAIN_PAGE_BUTTON_TEXT_CLASS } from "@/pageButtonClasses"
import { topicMemoriesDialogElements } from "./topicMemoriesDialogElements"

type TopicMemoriesDialogProps = {
	topicId: string
	entryCount: number
	canWrapHeader?: boolean
	topicMemoryCount?: number
	canRateTopicMemories?: boolean
	onTopicMemoryRemoved?: () => void
	client?: TopicMemoriesClient
	// the Journal’s labels for this Topic
	copy?: JournalCopy
}

/** Opens the shared Journal in the native focus-restoring Sheet. */
export function TopicMemoriesDialog({
	topicId,
	entryCount,
	canWrapHeader,
	topicMemoryCount,
	canRateTopicMemories,
	onTopicMemoryRemoved,
	client,
	copy = JOURNAL_COPY,
}: TopicMemoriesDialogProps) {
	// the Sheet returns focus to the independent Journal control when it closes
	const { data: session } = authClient().useSession()
	const userId = session?.user.id ?? null
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof Pressable>>(null)
	// Let the count and the button wrap independently beside a long history title.
	const journalControls = (
		<>
			<Text className="shrink text-right text-sm text-muted-foreground">
				{toScanHistoryCounts(entryCount, topicMemoryCount, copy)}
			</Text>
			<Button
				ref={triggerRef}
				variant="outline"
				className={PLAIN_PAGE_BUTTON_CLASS}
				accessibilityLabel={copy.buttonLabel}
				accessibilityState={{ expanded: isOpen }}
				onPress={() => setIsOpen(true)}
			>
				<Text>{copy.buttonIcon}</Text>
				<Text className={PLAIN_PAGE_BUTTON_TEXT_CLASS}>{copy.buttonLabel}</Text>
			</Button>
		</>
	)
	return (
		<>
			{canWrapHeader ? (
				journalControls
			) : (
				<View className="max-w-[60%] shrink flex-row flex-wrap items-center justify-end gap-2 sm:max-w-none">
					{journalControls}
				</View>
			)}
			{isOpen && (
				<Sheet
					title={toTopicMemoriesTitle(topicMemoryCount, copy)}
					titleIcon={copy.titleIcon}
					triggerRef={triggerRef}
					onClose={() => setIsOpen(false)}
				>
					<SharedTopicMemoriesDialog
						key={`${topicId}:${userId ?? ""}`}
						topicId={topicId}
						userId={userId}
						elements={topicMemoriesDialogElements}
						canRateTopicMemories={canRateTopicMemories}
						onTopicMemoryRemoved={onTopicMemoryRemoved}
						client={client}
						copy={copy}
					/>
				</Sheet>
			)}
		</>
	)
}
