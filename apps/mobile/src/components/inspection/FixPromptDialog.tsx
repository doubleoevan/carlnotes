import type { FixPromptExportScope } from "@carlnotes/core/components/FixPromptButton"
import {
	type FixPromptDialogElements,
	FixPromptDialog as SharedFixPromptDialog,
	FixPromptExportDialog as SharedFixPromptExportDialog,
	FixPromptPanel as SharedFixPromptPanel,
} from "@carlnotes/core/components/FixPromptDialog"
import type { FixPromptExportRequests, FixPromptRequests } from "@carlnotes/core/hooks/useFixPrompt"
import {
	FIX_PROMPT_EXPORT_COPY,
	type FixPromptDialogState,
	type FixPromptDialogTab,
	type FixPromptExportDialogState,
	toFixPromptExportFileName,
} from "@carlnotes/core/lib/fixPromptDialog"
import { cn } from "@carlnotes/nightshift/classNames"
import { type ComponentProps, type ComponentRef, type ReactNode, type RefObject, useMemo } from "react"
import { Pressable, View } from "react-native"
import { copyText } from "@/clipboard"
import { ChatMarkdown } from "@/components/chat/ChatMarkdown"
import { ScrollBox } from "@/components/common/ScrollBox"
import { Sheet } from "@/components/common/Sheet"
import { CardTopRow, MOBILE_CARD_SELECT } from "@/components/dashboard/dashboardElements"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { shareText } from "@/components/share/shareSheet"
import { DataTable } from "@/components/table/DataTable"
import { TopicInfoSection } from "@/components/topic/TopicInfoSection"

/**
 * The Fix Prompt dialog in a bottom sheet in place of the web's dialog: the tab row and the Fix Prompt, shown as soon as
 * it is read. Closing the sheet returns focus to the trigger, if given one.
 */
export function FixPromptDialog({
	topicId,
	inspectionFindingId,
	tabs,
	initialState,
	requests,
	triggerRef,
	onClose,
}: {
	topicId: string
	inspectionFindingId: string
	tabs?: FixPromptDialogTab[]
	initialState?: FixPromptDialogState
	requests?: FixPromptRequests
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
	onClose: () => void
}) {
	const elements = useTriggerSheetElements(triggerRef)
	return (
		<SharedFixPromptDialog
			topicId={topicId}
			inspectionFindingId={inspectionFindingId}
			tabs={tabs}
			initialState={initialState}
			requests={requests}
			copyToClipboard={copyText}
			onClose={onClose}
			elements={elements}
		/>
	)
}

/**
 * The export sheet in place of the web's dialog: one agent prompt for every issue the issues list shows, shown as soon
 * as it is read, with Share, which opens the share sheet with its text, in place of the web's Download beside Copy.
 * Closing the sheet returns focus to the trigger, if given one.
 */
export function FixPromptExportDialog({
	topicId,
	topicName,
	initialState,
	requests,
	triggerRef,
	onClose,
	...exportScope
}: FixPromptExportScope & {
	topicId: string
	topicName: string
	initialState?: FixPromptExportDialogState
	requests?: FixPromptExportRequests
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
	onClose: () => void
}) {
	const elements = useTriggerSheetElements(triggerRef)
	return (
		<SharedFixPromptExportDialog
			topicId={topicId}
			{...exportScope}
			fileName={toFixPromptExportFileName(topicName)}
			initialState={initialState}
			requests={requests}
			copyToClipboard={copyText}
			saveLabel={FIX_PROMPT_EXPORT_COPY.shareAction}
			saveText={shareText}
			onClose={onClose}
			elements={elements}
		/>
	)
}

/**
 * The Fix Prompt inside an Inspection Finding's popup, with no tab row and no sheet of its own, and the finding's buttons
 * at the bottom right.
 */
export function FixPromptPanel({
	topicId,
	inspectionFindingId,
	requests,
	findingActions,
}: {
	topicId: string
	inspectionFindingId: string
	requests?: FixPromptRequests
	findingActions?: ReactNode
}) {
	return (
		<View className="gap-3">
			<SharedFixPromptPanel
				topicId={topicId}
				inspectionFindingId={inspectionFindingId}
				requests={requests}
				findingActions={findingActions}
				copyToClipboard={copyText}
				elements={FIX_PROMPT_DIALOG_ELEMENTS}
			/>
		</View>
	)
}

// the elements with a sheet that returns focus to the trigger if given one
function useTriggerSheetElements(triggerRef?: RefObject<ComponentRef<typeof View> | null>): FixPromptDialogElements {
	return useMemo<FixPromptDialogElements>(
		() => ({
			...FIX_PROMPT_DIALOG_ELEMENTS,
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the trigger, so the sheet stays mounted
			Frame: (frameProps) => <FixPromptSheet {...frameProps} triggerRef={triggerRef} />,
		}),
		[triggerRef],
	)
}

// the sheet with the description over the dialog's parts, which returns focus to the trigger if given one
export function FixPromptSheet({
	title,
	description,
	triggerRef,
	onClose,
	children,
}: ComponentProps<FixPromptDialogElements["Frame"]> & { triggerRef?: RefObject<ComponentRef<typeof View> | null> }) {
	return (
		<Sheet title={title} triggerRef={triggerRef} onClose={onClose}>
			{!!description && <Text className="text-sm text-muted-foreground">{description}</Text>}
			<View className="mt-3 gap-3">{children}</View>
		</Sheet>
	)
}

// each tone's text classes, as the web's
const LINE_TONE_CLASSES = {
	muted: "text-sm text-muted-foreground",
	error: "text-sm text-destructive",
} as const

// the sheet, a tab row of pressables that wraps at large text sizes, the Nightshift button or its outline variant, the markdown rendered as a chat reply in the web's scroll
// box, the model table in the standard table card, the card's top row, and the Dashboard's select for the format
export const FIX_PROMPT_DIALOG_ELEMENTS: FixPromptDialogElements = {
	Frame: FixPromptSheet,
	Tabs: ({ label, children }) => (
		<View
			accessibilityRole="tablist"
			accessibilityLabel={label}
			className="flex-row flex-wrap gap-2 border-b border-border"
		>
			{children}
		</View>
	),
	Tab: ({ label, className, isSelected, onSelect }) => (
		<Pressable
			accessibilityRole="tab"
			accessibilityLabel={label}
			accessibilityState={{ selected: isSelected }}
			onPress={onSelect}
			className={cn(className, "min-h-12 min-w-12 justify-center")}
		>
			<Text className={isSelected ? "text-sm font-bold" : "text-sm font-semibold text-muted-foreground"}>{label}</Text>
		</Pressable>
	),
	Button: ({ label, onPress, isPlain }) => (
		<Button
			variant={isPlain ? "outline" : "default"}
			accessibilityLabel={label}
			onPress={onPress}
			hasFullTouchTarget
			className="self-start"
		>
			<Text>{label}</Text>
		</Button>
	),
	Line: ({ text, tone }) => (
		<Text accessibilityRole={tone === "error" ? "alert" : undefined} className={LINE_TONE_CLASSES[tone]}>
			{text}
		</Text>
	),
	// the text does not select, so Copy takes the markdown itself
	FixPromptText: ({ text }) => (
		<ScrollBox scrollToTopOn={text}>
			<ChatMarkdown markdown={text} isSelectable={false} isCodeBlockBare />
		</ScrollBox>
	),
	ModelSection: TopicInfoSection,
	ModelTable: ({ columns, modelLines, getRowId }) => (
		<DataTable rows={modelLines} columns={columns} valueByKey={{}} getRowId={getRowId} />
	),
	Row: ({ start, end }) => <CardTopRow line={start} select={end} />,
	Select: MOBILE_CARD_SELECT,
}
