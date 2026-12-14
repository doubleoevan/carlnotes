import type { CopyFormatsDialogElements } from "@carlnotes/core/components/CopyFormatsDialog"
import { type ComponentRef, type RefObject, useMemo } from "react"
import type { View } from "react-native"
import { copyText } from "@/clipboard"
import { FIX_PROMPT_DIALOG_ELEMENTS, FixPromptSheet } from "@/components/inspection/FixPromptDialog"
import { Text } from "@/components/primitives/text"

/**
 * The mobile elements for a copy dialog: the Fix Prompt dialog's frame, tabs, row, and button, the clipboard, and a
 * selectable snippet.
 */
export const COPY_FORMATS_DIALOG_ELEMENTS: CopyFormatsDialogElements = {
	...FIX_PROMPT_DIALOG_ELEMENTS,
	copyToClipboard: copyText,
	Snippet: ({ text }) => (
		<Text selectable className="rounded-md border border-border bg-muted p-3 font-mono text-sm">
			{text}
		</Text>
	),
}

/**
 * Returns the copy dialog's elements with a sheet that returns focus to the trigger, if given one.
 */
export function useCopyFormatsDialogElements(
	triggerRef?: RefObject<ComponentRef<typeof View> | null>,
): CopyFormatsDialogElements {
	return useMemo<CopyFormatsDialogElements>(
		() => ({
			...COPY_FORMATS_DIALOG_ELEMENTS,
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the trigger, so the sheet stays mounted
			Frame: (frameProps) => <FixPromptSheet {...frameProps} triggerRef={triggerRef} />,
		}),
		[triggerRef],
	)
}
