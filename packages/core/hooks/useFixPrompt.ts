// an Inspection Finding's Fix Prompt as its dialog reads it, and the export of the issues list's findings as its dialog
// reads it: one read as the dialog opens, which the api builds from the findings at once and which costs nothing
import {
	type FixPromptExportRequestOptions,
	type FixPromptRequestOptions,
	readFixPrompt,
	readFixPromptExport,
} from "@carlnotes/client/fixPromptClient"
import type { FixPrompt, FixPromptExport } from "@carlnotes/contracts/fixPrompts"
import { useEffect, useState } from "react"
import {
	type FixPromptDialogState,
	type FixPromptExportDialogState,
	LOADING_FIX_PROMPT_DIALOG,
} from "../lib/fixPromptDialog"
import { useStableCallback } from "./useStableCallback"

// the read, which a story replaces
export type FixPromptRequests = { readFixPrompt: (options: FixPromptRequestOptions) => Promise<FixPrompt> }

// the export's read, which a story replaces
export type FixPromptExportRequests = {
	readFixPromptExport: (options: FixPromptExportRequestOptions) => Promise<FixPromptExport>
}

// the api's reads
const API_REQUESTS: FixPromptRequests = { readFixPrompt }
const API_EXPORT_REQUESTS: FixPromptExportRequests = { readFixPromptExport }

// the Topic and the Inspection Finding, the state a story opens the dialog in in place of the read, and the requests,
// which a story replaces
type UseFixPromptOptions = FixPromptRequestOptions & {
	initialState?: FixPromptDialogState
	requests?: FixPromptRequests
}

// the Topic and the export's scope, the state a story opens the dialog in, and the requests
type UseFixPromptExportOptions = FixPromptExportRequestOptions & {
	initialState?: FixPromptExportDialogState
	requests?: FixPromptExportRequests
}

/**
 * Returns an Inspection Finding's Fix Prompt dialog state: the read under way, the Fix Prompt, or the line that says the
 * read failed.
 */
export function useFixPrompt({
	topicId,
	inspectionFindingId,
	initialState,
	requests = API_REQUESTS,
}: UseFixPromptOptions): FixPromptDialogState {
	return useDialogRead(initialState, async () => {
		const fixPrompt = await requests.readFixPrompt({ topicId, inspectionFindingId }).catch(() => null)
		return fixPrompt ? { status: "ready", fixPrompt } : { status: "unreadable" }
	})
}

/**
 * Returns the export dialog's state: the read under way, the export of every issue of the scope, or the line that says
 * the read failed. The scope is read as the dialog opens.
 */
export function useFixPromptExport({
	initialState,
	requests = API_EXPORT_REQUESTS,
	...requestOptions
}: UseFixPromptExportOptions): FixPromptExportDialogState {
	return useDialogRead(initialState, async () => {
		const fixPromptExport = await requests.readFixPromptExport(requestOptions).catch(() => null)
		return fixPromptExport ? { status: "ready", fixPromptExport } : { status: "unreadable" }
	})
}

// a dialog's state, loading until its one read as it opens returns, or the state a story opened it in with no read
function useDialogRead<DialogState>(
	initialState: DialogState | undefined,
	readDialogState: () => Promise<DialogState>,
): DialogState | typeof LOADING_FIX_PROMPT_DIALOG {
	// the dialog's state, and whether a story opened it in a state of its own
	const [dialogState, setDialogState] = useState<DialogState | typeof LOADING_FIX_PROMPT_DIALOG>(
		initialState ?? LOADING_FIX_PROMPT_DIALOG,
	)
	const isOpenedInState = initialState !== undefined
	const read = useStableCallback(readDialogState)

	// read once as the dialog opens, unless a story opened it in a state of its own
	useEffect(() => {
		if (isOpenedInState) {
			return
		}

		// the read, whose result a closed dialog drops
		let isOpen = true
		void read().then((readState) => isOpen && setDialogState(readState))
		return () => {
			isOpen = false
		}
	}, [isOpenedInState, read])
	return dialogState
}
