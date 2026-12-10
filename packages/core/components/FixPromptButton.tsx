import type { FixPromptExportRequestOptions } from "@carlnotes/client/fixPromptClient"
import { type ComponentType, useState } from "react"
import type { FixPromptExportRequests, FixPromptRequests } from "../hooks/useFixPrompt"
import { FIX_PROMPT_COPY, FIX_PROMPT_EXPORT_COPY } from "../lib/fixPromptDialog"

// the Topic and the Inspection Finding, and the requests a story gives the dialog
type FixPromptSubjectProps = { topicId: string; inspectionFindingId: string; requests?: FixPromptRequests }

// what an export holds: the open issues of the issues list, or a report card row's subject in its order with only
// the findings the latest Inspection read
export type FixPromptExportScope = Pick<
	FixPromptExportRequestOptions,
	"statuses" | "subject" | "order" | "isInspected" | "packageNameSearch" | "packageChangeFilters"
>

// the Topic with its name for the file's, the export's scope, and the requests a story gives the dialog
type FixPromptExportSubjectProps = FixPromptExportScope & {
	topicId: string
	topicName: string
	requests?: FixPromptExportRequests
}

// each app's button
type ButtonElement = ComponentType<{ label: string; onPress: () => void }>

// each app's button, and its Fix Prompt dialog, drawn while it is open
export type FixPromptButtonElements = {
	Button: ButtonElement
	Dialog: ComponentType<FixPromptSubjectProps & { onClose: () => void }>
}

// each app's button, and its export dialog, drawn while it is open
export type FixPromptExportButtonElements = {
	Button: ButtonElement
	Dialog: ComponentType<FixPromptExportSubjectProps & { onClose: () => void }>
}

/**
 * The "Fix prompt" button of one Inspection Finding, which holds no price and no status and opens its Fix Prompt
 * dialog. The caller shows it only to whoever passes `fixPrompt:read`.
 */
export function FixPromptButton({
	elements,
	...subjectProps
}: FixPromptSubjectProps & { elements: FixPromptButtonElements }) {
	return <DialogButton label={FIX_PROMPT_COPY.buttonLabel} dialogProps={subjectProps} elements={elements} />
}

/**
 * The "Export prompt" button of an inspection Topic's issues list, which opens the export of every open issue the
 * list holds, or a report card's "Fix all" or "Fix" under its own label. The caller shows it only to whoever passes
 * `fixPrompt:read`.
 */
export function FixPromptExportButton({
	label = FIX_PROMPT_EXPORT_COPY.buttonLabel,
	elements,
	...subjectProps
}: FixPromptExportSubjectProps & { label?: string; elements: FixPromptExportButtonElements }) {
	return <DialogButton label={label} dialogProps={subjectProps} elements={elements} />
}

// a button that opens its dialog with the props given, drawn while it is open
function DialogButton<DialogProps extends object>({
	label,
	dialogProps,
	elements: { Button, Dialog },
}: {
	label: string
	dialogProps: DialogProps
	elements: { Button: ButtonElement; Dialog: ComponentType<DialogProps & { onClose: () => void }> }
}) {
	const [isDialogOpen, setIsDialogOpen] = useState(false)
	return (
		<>
			<Button label={label} onPress={() => setIsDialogOpen(true)} />
			{isDialogOpen && <Dialog {...dialogProps} onClose={() => setIsDialogOpen(false)} />}
		</>
	)
}
