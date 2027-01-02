// the web's elements for the shared copy dialog that the topic widget and the inspection README badge open
import type { CopyFormatsDialogElements } from "@carlnotes/core/components/CopyFormatsDialog"
import { FIX_PROMPT_DIALOG_ELEMENTS } from "@/components/inspection/FixPromptDialog"
import { copyToClipboard } from "@/lib/clipboard"

/**
 * The web's elements for a copy dialog: the Fix Prompt dialog's frame, tabs, row, and button, the browser clipboard,
 * and a selectable snippet.
 */
export const COPY_FORMATS_DIALOG_ELEMENTS: CopyFormatsDialogElements = {
	...FIX_PROMPT_DIALOG_ELEMENTS,
	copyToClipboard,
	Snippet: ({ text }) => (
		<pre className="rounded-md border bg-muted p-3 font-mono text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
			{text}
		</pre>
	),
}
