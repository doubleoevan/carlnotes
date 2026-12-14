import { type ComponentProps, useState } from "react"
import { NotesList } from "@/components/note/NotesList"
import { Button } from "@/components/primitives/button"
import { callMcpViewTool, PAGE_FAILED_TEXT, toMcpViewData } from "./mcpViewHost"

// the tool that reads a page's notes, which Load more notes calls with the cursor of the next page
const READ_NOTES_TOOL = "read_notes"

/**
 * A page's notes in an MCP view: the notes read so far in the site's notes table, and below them a Load more notes
 * button that reads the next page through read_notes and adds its notes to the table.
 */
export function McpViewNotesList({
	pageId,
	notesResponse,
	...notesListProps
}: ComponentProps<typeof NotesList> & { pageId: string }) {
	// the notes the MCP view holds, the cursor of the next page, and the load's state
	const [notes, setNotes] = useState(notesResponse.notes)
	const [nextCursor, setNextCursor] = useState(notesResponse.nextCursor)
	const [isLoadingMoreNotes, setIsLoadingMoreNotes] = useState(false)
	const [loadError, setLoadError] = useState<string | null>(null)

	// read the page after the cursor through the tool, and show the failure line if it returns none
	const handleLoadMoreNotes = async (): Promise<void> => {
		if (!nextCursor) {
			return
		}
		setIsLoadingMoreNotes(true)
		setLoadError(null)
		try {
			// the same page the view shows, after the cursor
			const pageArguments = notesListProps.pageType === "team" ? { team_id: pageId } : { topic_id: pageId }
			const toolResult = await callMcpViewTool(READ_NOTES_TOOL, { ...pageArguments, cursor: nextCursor })
			const nextNotesResponse = toolResult.isError ? null : toMcpViewData(toolResult._meta).notes?.notesResponse
			if (!nextNotesResponse) {
				setLoadError(PAGE_FAILED_TEXT)
				return
			}

			// the page's notes go below the ones the view holds
			setNotes((currentNotes) => [...currentNotes, ...nextNotesResponse.notes])
			setNextCursor(nextNotesResponse.nextCursor)
		} catch {
			setLoadError(PAGE_FAILED_TEXT)
		} finally {
			setIsLoadingMoreNotes(false)
		}
	}
	return (
		<>
			<NotesList {...notesListProps} notesResponse={{ ...notesResponse, notes }} />
			{nextCursor && (
				<div className="flex justify-center py-2">
					<Button variant="outline" size="sm" disabled={isLoadingMoreNotes} onClick={() => void handleLoadMoreNotes()}>
						Load more notes
					</Button>
				</div>
			)}
			{loadError && (
				<p role="alert" className="text-muted-foreground text-center text-sm">
					{loadError}
				</p>
			)}
		</>
	)
}
