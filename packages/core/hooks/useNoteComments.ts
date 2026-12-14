import {
	deleteNoteComment as deleteNoteCommentRequest,
	fetchNoteComments,
	postNoteComment as postNoteCommentRequest,
} from "@carlnotes/client/noteClient"
import type { NoteComment } from "@carlnotes/contracts/notes"
import { useEffect, useRef, useState } from "react"

// the open note's thread, the read of its earlier comments, and the two writes that change it
export type NoteCommentThread = {
	comments: NoteComment[]
	isLoading: boolean
	hasError: boolean
	retry: () => void
	// whether earlier comments remain, and the read that puts their page above the thread
	hasEarlierComments: boolean
	loadEarlierComments: () => Promise<boolean>
	postNoteComment: (body: string) => Promise<boolean>
	deleteNoteComment: (commentId: string) => Promise<boolean>
}

// one open note's load state, which a response for a note no longer open does not change
type NoteCommentsLifetime = {
	noteId: string
	isActive: boolean
	changes: number
	isPosting: boolean
	isLoading: boolean
	isLoadingEarlier: boolean
}

/**
 * Loads a note's newest comments and the earlier ones a page at a time, and retains only acknowledged posts and
 * deletions.
 */
export function useNoteComments(noteId: string): NoteCommentThread {
	// keep the last confirmed thread while a retry loads, with the cursor of its earlier comments
	const [comments, setComments] = useState<NoteComment[]>([])
	const [earlierCommentsCursor, setEarlierCommentsCursor] = useState<string | null>(null)
	const [isLoading, setIsLoading] = useState(true)
	const [hasError, setHasError] = useState(false)
	const retryRef = useRef<() => void>(() => {})
	const lifetimeRef = useRef<NoteCommentsLifetime>(toNoteCommentsLifetime(noteId))

	// one load per note. a slow response for a note no longer open is dropped
	useEffect(() => {
		const lifetime = toNoteCommentsLifetime(noteId)
		lifetimeRef.current = lifetime
		setComments([])
		setEarlierCommentsCursor(null)
		// retire each previous request when a retry starts
		let isCurrent = true
		let requestVersion = 0

		// keep the loaded thread only while this note is still the one open
		function loadComments(): void {
			const currentRequestVersion = ++requestVersion
			const mutationVersion = lifetime.changes
			setIsLoading(true)
			lifetime.isLoading = true
			setHasError(false)

			// the newest page and the cursor of the comments before it
			void fetchNoteComments(noteId)
				.then((noteCommentPage) => {
					if (isCurrent && currentRequestVersion === requestVersion && mutationVersion === lifetime.changes) {
						setComments(noteCommentPage.comments)
						setEarlierCommentsCursor(noteCommentPage.nextCursor)
					}
				})
				// a failed read shows its retry
				.catch(() => {
					if (isCurrent && currentRequestVersion === requestVersion) {
						setHasError(true)
					}
				})
				// either way the load ends
				.finally(() => {
					if (isCurrent && currentRequestVersion === requestVersion) {
						setIsLoading(false)
						lifetime.isLoading = false
					}
				})
		}

		// start the first read and retain its retry for the current note
		retryRef.current = loadComments
		loadComments()

		// the cleanup marks the load stale
		return () => {
			isCurrent = false
			lifetime.isActive = false
		}
	}, [noteId])

	// put the page of comments before the oldest loaded one above the thread. only a failed read returns false
	async function loadEarlierComments(): Promise<boolean> {
		const noteCommentsLifetime = lifetimeRef.current
		// nothing to read with no earlier page, a closed or changed note, or a first read still loading
		if (
			!earlierCommentsCursor ||
			!noteCommentsLifetime.isActive ||
			noteCommentsLifetime.noteId !== noteId ||
			noteCommentsLifetime.isLoading
		) {
			return true
		}

		// one earlier read at a time
		if (noteCommentsLifetime.isLoadingEarlier) {
			return true
		}

		// the earlier page, unless the note closed while it loaded
		noteCommentsLifetime.isLoadingEarlier = true
		const earlierCommentPage = await fetchNoteComments(noteId, { noteCommentCursor: earlierCommentsCursor }).catch(
			() => null,
		)
		noteCommentsLifetime.isLoadingEarlier = false
		if (!earlierCommentPage) {
			return false
		}

		// a closed note keeps nothing
		if (!noteCommentsLifetime.isActive) {
			return true
		}

		// the earlier comments go above the thread once each, and the cursor moves to the comments before them
		setComments((currentComments) => {
			const currentCommentIds = new Set(currentComments.map((comment) => comment.id))
			return [
				...earlierCommentPage.comments.filter((comment) => !currentCommentIds.has(comment.id)),
				...currentComments,
			]
		})
		setEarlierCommentsCursor(earlierCommentPage.nextCursor)
		return true
	}

	// append the posted comment to the thread's end
	async function postNoteComment(body: string): Promise<boolean> {
		const lifetime = lifetimeRef.current
		if (!lifetime.isActive || lifetime.noteId !== noteId || lifetime.isPosting || lifetime.isLoading) {
			return false
		}
		// one post at a time, kept only while the note is open
		lifetime.isPosting = true
		const postedComment = await postNoteCommentRequest(noteId, body).catch(() => null)
		lifetime.isPosting = false
		if (!postedComment || !lifetime.isActive) {
			return false
		}

		// the posted comment goes at the thread's end once
		lifetime.changes += 1
		setComments((currentComments) => [
			...currentComments.filter((comment) => comment.id !== postedComment.id),
			postedComment,
		])
		return true
	}

	// take the deleted comment out of the thread
	async function deleteNoteComment(commentId: string): Promise<boolean> {
		const lifetime = lifetimeRef.current
		if (!lifetime.isActive || lifetime.noteId !== noteId || lifetime.isLoading) {
			return false
		}

		// the comment leaves the thread once the server accepts its delete
		const isDeleted = await deleteNoteCommentRequest(noteId, commentId).catch(() => false)
		if (isDeleted && lifetime.isActive) {
			lifetime.changes += 1
			setComments((currentComments) => currentComments.filter((comment) => comment.id !== commentId))
		}
		return isDeleted
	}

	// the thread, the read of its earlier comments, and its two writes
	return {
		comments,
		isLoading,
		hasError,
		retry: () => retryRef.current(),
		hasEarlierComments: earlierCommentsCursor !== null,
		loadEarlierComments,
		postNoteComment,
		deleteNoteComment,
	}
}

// a newly open note's load state, loading its first page
function toNoteCommentsLifetime(noteId: string): NoteCommentsLifetime {
	return { noteId, isActive: true, changes: 0, isPosting: false, isLoading: true, isLoadingEarlier: false }
}
