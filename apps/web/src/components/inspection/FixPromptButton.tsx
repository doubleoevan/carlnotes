import {
	type FixPromptButtonElements,
	type FixPromptExportButtonElements,
	type FixPromptExportScope,
	FixPromptButton as SharedFixPromptButton,
	FixPromptExportButton as SharedFixPromptExportButton,
} from "@carlnotes/core/components/FixPromptButton"
import type { FixPromptExportRequests, FixPromptRequests } from "@carlnotes/core/hooks/useFixPrompt"
import { Button } from "@/components/primitives/button"
import { FixPromptDialog, FixPromptExportDialog } from "./FixPromptDialog"

/**
 * The "Fix prompt" button of one Inspection Finding, an outline button that opens its Fix Prompt dialog. The caller
 * shows it only to whoever passes `fixPrompt:read`.
 */
export function FixPromptButton({
	topicId,
	inspectionFindingId,
	requests,
}: {
	topicId: string
	inspectionFindingId: string
	requests?: FixPromptRequests
}) {
	return (
		<SharedFixPromptButton
			topicId={topicId}
			inspectionFindingId={inspectionFindingId}
			requests={requests}
			elements={FIX_PROMPT_BUTTON_ELEMENTS}
		/>
	)
}

/**
 * The "Export prompt" button of an inspection Topic's issues list, an outline button that opens the export of every
 * open issue the list holds. The caller shows it only to whoever passes `fixPrompt:read`.
 */
export function FixPromptExportButton({
	topicId,
	topicName,
	label,
	requests,
	...exportScope
}: FixPromptExportScope & {
	topicId: string
	topicName: string
	label?: string
	requests?: FixPromptExportRequests
}) {
	return (
		<SharedFixPromptExportButton
			topicId={topicId}
			topicName={topicName}
			label={label}
			requests={requests}
			{...exportScope}
			elements={FIX_PROMPT_EXPORT_BUTTON_ELEMENTS}
		/>
	)
}

// the small outline button, and the browser dialog. the dialog returns focus to the button on its own
const FIX_PROMPT_BUTTON_ELEMENTS: FixPromptButtonElements = {
	Button: ({ label, onPress }) => (
		<Button variant="outline" size="sm" onClick={onPress} className="w-fit">
			{label}
		</Button>
	),
	Dialog: FixPromptDialog,
}

// the same button, and the export's browser dialog
const FIX_PROMPT_EXPORT_BUTTON_ELEMENTS: FixPromptExportButtonElements = {
	Button: FIX_PROMPT_BUTTON_ELEMENTS.Button,
	Dialog: FixPromptExportDialog,
}
