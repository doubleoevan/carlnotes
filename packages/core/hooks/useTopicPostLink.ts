// a Topic Post editor's link: the link field under the title, or in a new draft's link form card above it, the plain
// text note a link Topic Post has in place of the rich text body, the link card of the saved link, and the switches
// between written and link mode
import { fetchTopicPostLinkPreview } from "@carlnotes/client/topicPostClient"
import { type ChatLinkPreview, toUrlOnlyLinkPreview } from "@carlnotes/contracts/chat"
import {
	isLinkTopicPost,
	TOPIC_POST_TITLE_MAX_CHARS,
	type TopicPostResponse,
	toLinkFieldUrl,
	toTopicPostNoteHtml,
	toTopicPostNoteText,
} from "@carlnotes/contracts/topicPosts"
import { useEffect, useRef, useState } from "react"
import { useStableCallback } from "./useStableCallback"
import type { useTopicPostSave } from "./useTopicPostSave"

// the Topic Post the editor opened on, its save, the written body as last kept, and what a return to written mode shows
type UseTopicPostLinkOptions = {
	topicPost: Pick<TopicPostResponse, "id" | "html" | "publishedAt" | "kind" | "linkUrl" | "linkPreview">
	topicPostSave: ReturnType<typeof useTopicPostSave>
	readWrittenHtml: () => string
	onReturnToWrittenMode: (html: string) => void
	// whether the draft's form is kept: a draft that was not new, or a new one after its first save
	isFormKept: boolean
	// the preview request. a story passes a fake
	fetchLinkPreview?: typeof fetchTopicPostLinkPreview
}

// whether the Topic Post shows the link field and is in link mode, the field and the note, the card, and their changes
type TopicPostLink = {
	isLinkFieldShown: boolean
	isLinkMode: boolean
	// a new draft's link clears with the field's clear button. a published link Topic Post and a kept link draft keep a
	// link
	isLinkClearable: boolean
	linkFieldValue: string
	linkUrl: string | null
	noteText: string
	linkPreview: ChatLinkPreview | null
	changeLinkField: (value: string) => void
	clearLink: () => void
	changeNote: (noteText: string) => void
	// put back the link the server holds after it rejected a new one, unless the field has moved on to another link
	restoreSavedLink: (rejectedLinkUrl: string | null) => void
}

/**
 * Holds a Topic Post editor's link field, its note, and its link card. A field that reads as a url switches a draft to
 * link mode, the card loads once the link is saved, and an empty title takes the article's title.
 */
export function useTopicPostLink({
	topicPost,
	topicPostSave,
	readWrittenHtml,
	onReturnToWrittenMode,
	isFormKept,
	fetchLinkPreview = fetchTopicPostLinkPreview,
}: UseTopicPostLinkOptions): TopicPostLink {
	// a published link Topic Post and a kept link draft stay link Topic Posts. a kept written Topic Post has no link
	// field
	const isLinkKept =
		(topicPost.publishedAt !== null && isLinkTopicPost(topicPost)) ||
		(isFormKept && topicPostSave.savedLinkUrl !== null)
	const isLinkFieldShown = isLinkKept || (topicPost.publishedAt === null && !isFormKept)

	// the field, the note, and whether the field reads as a link
	const [linkFieldValue, setLinkFieldValue] = useState(topicPost.linkUrl ?? "")
	const [noteText, setNoteText] = useState(() =>
		isLinkTopicPost(topicPost) ? toTopicPostNoteText(topicPost.html) : "",
	)
	const linkUrl = toLinkFieldUrl(linkFieldValue)
	const isLinkMode = isLinkKept || linkUrl !== null

	// the card of the saved link, the link it was read for, and the link the next save sends
	const [linkPreview, setLinkPreview] = useState(topicPost.linkPreview ?? null)
	const linkPreviewUrlRef = useRef(topicPost.linkPreview ? topicPost.linkUrl : null)
	const nextSaveLinkUrlRef = useRef(topicPost.linkUrl ?? null)

	// a loaded card shows, and an empty title takes the article's title
	const handleLinkPreview = useStableCallback((loadedLinkPreview: ChatLinkPreview) => {
		setLinkPreview(loadedLinkPreview)
		if (topicPostSave.title.trim() === "" && loadedLinkPreview.title) {
			topicPostSave.setTitle(loadedLinkPreview.title.slice(0, TOPIC_POST_TITLE_MAX_CHARS).trim())
		}
	})

	// read a saved link's card. the previous card leaves while it loads
	const readLinkPreview = useStableCallback((readLinkUrl: string | null) => {
		// clear the previous card, and show none for a Topic Post with no saved link
		linkPreviewUrlRef.current = readLinkUrl
		setLinkPreview(null)
		if (!readLinkUrl) {
			return
		}

		// read the card from the api
		void fetchLinkPreview(topicPost.id)
			.catch(() => null)
			.then((loadedLinkPreview) => {
				// a card read for a link that changed since, or that the next save replaces, is dropped. a dropped read
				// leaves its link unread, so putting the link back reads it again
				if (linkPreviewUrlRef.current !== readLinkUrl) {
					return
				}
				if (nextSaveLinkUrlRef.current !== readLinkUrl) {
					linkPreviewUrlRef.current = null
					return
				}

				// show the loaded card, or the url alone if the read failed
				handleLinkPreview(loadedLinkPreview ?? toUrlOnlyLinkPreview(readLinkUrl))
			})
	})

	// read the card once a new link is saved. a card already read for the saved link stays
	const { savedLinkUrl } = topicPostSave
	useEffect(() => {
		if (savedLinkUrl !== linkPreviewUrlRef.current) {
			readLinkPreview(savedLinkUrl)
		}
	}, [savedLinkUrl, readLinkPreview])

	// save a link, or no link, and keep it as the link the next save sends
	function saveLink(link: { linkUrl: string | null; html: string }): void {
		nextSaveLinkUrlRef.current = link.linkUrl
		topicPostSave.setLink(link)
	}

	// return to written mode with the note's paragraphs as the body
	function returnToWrittenMode(): void {
		const noteHtml = toTopicPostNoteHtml(noteText)
		onReturnToWrittenMode(noteHtml)
		saveLink({ linkUrl: null, html: noteHtml })
	}

	// move to a link, or back to written mode if the field no longer reads as one
	function changeLinkField(nextLinkFieldValue: string): void {
		setLinkFieldValue(nextLinkFieldValue)
		const nextLinkUrl = toLinkFieldUrl(nextLinkFieldValue)

		// a kept link Topic Post saves a new link and keeps its link while the field is not one
		if (isLinkKept) {
			if (nextLinkUrl) {
				saveLink({ linkUrl: nextLinkUrl, html: toTopicPostNoteHtml(noteText) })
			}
			return
		}

		// a written draft's body becomes the note's plain text, and a link draft keeps its note
		if (nextLinkUrl) {
			const nextNoteText = isLinkMode ? noteText : toTopicPostNoteText(readWrittenHtml())
			setNoteText(nextNoteText)
			saveLink({ linkUrl: nextLinkUrl, html: toTopicPostNoteHtml(nextNoteText) })
			return
		}

		// a field that no longer reads as a link returns a link draft to written mode
		if (isLinkMode) {
			returnToWrittenMode()
		}
	}

	// what the editor shows
	return {
		isLinkFieldShown,
		isLinkMode,
		isLinkClearable: !isLinkKept,
		linkFieldValue,
		linkUrl,
		noteText,
		linkPreview,

		// the field's changes, its clear button, the note's changes, and the saved link put back while the field still
		// holds the rejected link
		changeLinkField,
		clearLink: () => changeLinkField(""),
		changeNote: (nextNoteText) => {
			setNoteText(nextNoteText)
			topicPostSave.scheduleHtml(toTopicPostNoteHtml(nextNoteText))
		},
		restoreSavedLink: (rejectedLinkUrl) => {
			// put the saved link back, and read its card again if its earlier read was dropped
			if (nextSaveLinkUrlRef.current !== rejectedLinkUrl) {
				return
			}
			changeLinkField(savedLinkUrl ?? "")
			if (savedLinkUrl !== linkPreviewUrlRef.current) {
				readLinkPreview(savedLinkUrl)
			}
		},
	}
}
