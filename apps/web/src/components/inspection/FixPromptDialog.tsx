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
import { visitAction } from "@carlnotes/core/lib/visitActions"
import { cn } from "@carlnotes/nightshift/classNames"
import type { ComponentProps, ReactNode } from "react"
import { ChatMarkdown } from "@/components/chat/ChatMarkdown"
import { ScrollBox } from "@/components/common/ScrollBox"
import { CardTopRow, WEB_CARD_SELECT } from "@/components/dashboard/dashboardElements"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/primitives/dialog"
import { DataTable } from "@/components/table/DataTable"
import { TopicInfoSection } from "@/components/topic/TopicInfoSection"
import { useIsMounted } from "@/hooks/useBrowserValue"
import { copyToClipboard } from "@/lib/clipboard"
import { downloadMarkdownFile, toMarkdownFile } from "@/lib/markdownFile"
import { canShareMarkdownFile, openShareSheet } from "@/lib/shareSheet"
import { TABLE_NARROW_FIRST_COLUMN_CLASS } from "@/lib/tableClasses"
import { CommitTooltip } from "./CommitTooltip"

/**
 * The Fix Prompt dialog in a browser dialog: the tab row and the Fix Prompt, shown as soon as it is read.
 */
export function FixPromptDialog({
	topicId,
	inspectionFindingId,
	tabs,
	initialState,
	requests,
	onClose,
}: {
	topicId: string
	inspectionFindingId: string
	tabs?: FixPromptDialogTab[]
	initialState?: FixPromptDialogState
	requests?: FixPromptRequests
	onClose: () => void
}) {
	return (
		<SharedFixPromptDialog
			topicId={topicId}
			inspectionFindingId={inspectionFindingId}
			tabs={tabs}
			initialState={initialState}
			requests={requests}
			copyToClipboard={copyToClipboard}
			onClose={onClose}
			elements={FIX_PROMPT_DIALOG_ELEMENTS}
		/>
	)
}

/**
 * One Inspection Finding's Fix Prompt without the dialog, as the finding's popup shows it, with the finding's buttons at
 * the bottom right.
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
		<div className="flex flex-col gap-3">
			<SharedFixPromptPanel
				topicId={topicId}
				inspectionFindingId={inspectionFindingId}
				requests={requests}
				findingActions={findingActions}
				copyToClipboard={copyToClipboard}
				elements={FIX_PROMPT_DIALOG_ELEMENTS}
			/>
		</div>
	)
}

/**
 * The export dialog in a browser dialog: one agent prompt for every issue the issues list shows, shown as soon as it is
 * read, with Download, which saves it as the Topic's markdown file, beside Copy. A phone shares that file instead.
 */
export function FixPromptExportDialog({
	topicId,
	topicName,
	initialState,
	requests,
	onClose,
	...exportScope
}: FixPromptExportScope & {
	topicId: string
	topicName: string
	initialState?: FixPromptExportDialogState
	requests?: FixPromptExportRequests
	onClose: () => void
}) {
	// share the file if the phone's share sheet takes files. only a mounted dialog can ask the browser
	const canShareExportFile = useIsMounted() && canShareMarkdownFile()
	return (
		<SharedFixPromptExportDialog
			topicId={topicId}
			{...exportScope}
			fileName={toFixPromptExportFileName(topicName)}
			initialState={initialState}
			requests={requests}
			copyToClipboard={copyToClipboard}
			saveLabel={canShareExportFile ? FIX_PROMPT_EXPORT_COPY.shareAction : FIX_PROMPT_EXPORT_COPY.downloadAction}
			saveText={(exportFile) => void shareOrDownloadExportFile({ ...exportFile, canShareExportFile })}
			onClose={onClose}
			elements={FIX_PROMPT_DIALOG_ELEMENTS}
		/>
	)
}

// shares the prompt's file on a phone, or downloads the file if the share sheet can't open.
// a finished share or download is reported
async function shareOrDownloadExportFile({
	text: markdownText,
	fileName,
	canShareExportFile,
}: {
	text: string
	fileName: string
	canShareExportFile: boolean
}): Promise<void> {
	const shareSheetResult = canShareExportFile
		? await openShareSheet({ files: [toMarkdownFile({ markdownText, fileName })] })
		: "unavailable"
	if (shareSheetResult === "unavailable") {
		downloadMarkdownFile({ markdownText, fileName })
		visitAction("visit_fix_prompt_exported", { action: "download" })
	} else if (shareSheetResult === "shared") {
		visitAction("visit_fix_prompt_exported", { action: "share" })
	}
}

// the Fix Prompt's markdown rendered as a chat reply is, its code blocks highlighted and bare, in the named scroll box,
// which goes back to its top for another format. the text does not select, so Copy takes the markdown itself
function FixPromptText({ label, text }: ComponentProps<FixPromptDialogElements["FixPromptText"]>) {
	return (
		<section aria-label={label} className="cursor-default select-none">
			<ScrollBox scrollToTopOn={text}>
				<ChatMarkdown markdown={text} isCodeBlockBare />
			</ScrollBox>
		</section>
	)
}

// each tone's text classes
const LINE_TONE_CLASSES = {
	muted: "text-sm text-muted-foreground",
	error: "text-sm text-destructive",
} as const

// the browser dialog, a tab row of buttons, the standard button or its outline variant, the markdown in the scroll box, the model table in the
// standard table card, the card's top row, and the Dashboard's select for the format
export const FIX_PROMPT_DIALOG_ELEMENTS: FixPromptDialogElements = {
	Frame: ({ title, description, onClose, children }) => (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto sm:max-w-2xl">
				<DialogTitle>{title}</DialogTitle>
				<DialogDescription>{description}</DialogDescription>
				{children}
			</DialogContent>
		</Dialog>
	),
	// a tab row that wraps at large text sizes, as the mobile one does
	Tabs: ({ label, children }) => (
		<div role="tablist" aria-label={label} className="flex flex-row flex-wrap gap-1 border-b">
			{children}
		</div>
	),
	Tab: ({ label, className, isSelected, onSelect }) => (
		<button
			type="button"
			role="tab"
			aria-selected={isSelected}
			tabIndex={isSelected ? 0 : -1}
			onClick={onSelect}
			className={className}
			onKeyDown={(event) => {
				// move focus and selection together and wrap at the ends of the row
				const tab = event.currentTarget
				const firstTab = tab.parentElement?.firstElementChild
				const lastTab = tab.parentElement?.lastElementChild
				const tabsByKey = {
					ArrowLeft: tab.previousElementSibling ?? lastTab,
					ArrowRight: tab.nextElementSibling ?? firstTab,
					Home: firstTab,
					End: lastTab,
				}
				const targetTab = tabsByKey[event.key as keyof typeof tabsByKey]
				if (targetTab instanceof HTMLButtonElement) {
					event.preventDefault()
					targetTab.focus()
					targetTab.click()
				}
			}}
		>
			{label}
		</button>
	),
	Button: ({ label, onPress, isPlain }) => (
		<Button variant={isPlain ? "outline" : "default"} onClick={onPress} className="w-fit">
			{label}
		</Button>
	),
	// a line, under a commit's subject's tooltip if given
	Line: ({ text, tone, tooltip }) => (
		<CommitTooltip subject={tooltip}>
			<p role={tone === "error" ? "alert" : undefined} className={cn(LINE_TONE_CLASSES[tone], "break-words")}>
				{text}
			</p>
		</CommitTooltip>
	),
	FixPromptText,
	ModelSection: TopicInfoSection,
	ModelTable: ({ columns, modelLines, getRowId }) => (
		<DataTable
			rows={modelLines}
			columns={columns}
			valueByKey={{}}
			getRowId={getRowId}
			className={cn(TABLE_NARROW_FIRST_COLUMN_CLASS, "[&_tr>:last-child]:whitespace-nowrap")}
		/>
	),
	Row: ({ start, end }) => <CardTopRow line={start} select={end} />,
	Select: WEB_CARD_SELECT,
}
