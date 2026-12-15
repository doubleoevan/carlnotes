import { cn } from "@carlnotes/nightshift/classNames"
import { type ComponentType, type ReactNode, useState } from "react"
import { useCopyFeedback } from "../hooks/useCopyFeedback"
import { FIX_PROMPT_COPY } from "../lib/fixPromptDialog"
import { toTabClassName } from "../lib/tabClasses"
import { visitAction } from "../lib/visitActions"
import type { FixPromptDialogElements } from "./FixPromptDialog"

/**
 * The platform elements a copy dialog renders through: the frame, tabs, a row, a button, the snippet, and the clipboard.
 */
export type CopyFormatsDialogElements = Pick<FixPromptDialogElements, "Frame" | "Tabs" | "Tab" | "Button" | "Row"> & {
	Snippet: ComponentType<{ text: string }>
	copyToClipboard: (text: string) => Promise<boolean>
}

// the dialog's title and line, its format names, the format it opens on, each format's text, the tab row's label, the
// rows above the format tabs, and its elements
type CopyFormatsDialogProps<Format extends string> = {
	title: string
	description: string
	formatNames: readonly Format[]
	initialFormat?: Format
	formats: Record<Format, string>
	copyEvent?: "visit_topic_widget_copied" | "visit_inspection_badge_copied"
	formatLabel: string
	children?: ReactNode
	elements: CopyFormatsDialogElements
	onClose: () => void
}

/**
 * A dialog that copies one of several formats of the same snippet, opening on the given format or else the first.
 */
export function CopyFormatsDialog<Format extends string>({
	title,
	description,
	formatNames,
	initialFormat,
	formats: copyFormats,
	formatLabel,
	copyEvent,
	children,
	elements,
	onClose,
}: CopyFormatsDialogProps<Format>) {
	// the shown format, and the copy that confirms only a copy the clipboard took
	const [selectedFormatName, setSelectedFormatName] = useState<Format>(initialFormat ?? (formatNames[0] as Format))
	const { Frame, Snippet, Row, Button, copyToClipboard } = elements
	const { copiedLabel, markCopied } = useCopyFeedback()
	// mark the text that was copied, so a theme change or a late clipboard never confirms other text
	async function handleCopy(): Promise<void> {
		const selectedFormatText = copyFormats[selectedFormatName]
		if (await copyToClipboard(selectedFormatText)) {
			if (copyEvent) {
				visitAction(copyEvent, { format: selectedFormatName.replaceAll(" ", "_") })
			}
			markCopied(selectedFormatText)
		}
	}

	return (
		<Frame title={title} description={description} onClose={onClose}>
			{children}
			<FormatTabs
				label={formatLabel}
				names={formatNames}
				selectedName={selectedFormatName}
				elements={elements}
				onSelect={setSelectedFormatName}
			/>
			<Snippet text={copyFormats[selectedFormatName]} />
			<Row
				end={
					<Button
						label={
							copiedLabel === copyFormats[selectedFormatName]
								? FIX_PROMPT_COPY.copiedAction
								: FIX_PROMPT_COPY.copyAction
						}
						onPress={() => void handleCopy()}
					/>
				}
			/>
		</Frame>
	)
}

/**
 * A copy dialog's row of tabs, one per name, with the selected one marked.
 */
export function FormatTabs<Name extends string>({
	label,
	names,
	selectedName,
	elements: { Tabs, Tab },
	onSelect,
}: {
	label: string
	names: readonly Name[]
	selectedName: Name
	elements: Pick<CopyFormatsDialogElements, "Tabs" | "Tab">
	onSelect: (name: Name) => void
}) {
	return (
		<Tabs label={label}>
			{names.map((name) => (
				<Tab
					key={name}
					label={name}
					isSelected={selectedName === name}
					className={cn(toTabClassName(selectedName === name), "px-1 sm:px-3")}
					onSelect={() => onSelect(name)}
				/>
			))}
		</Tabs>
	)
}
