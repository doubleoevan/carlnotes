// a Topic Post's editor: its title over the link field, over the rich text editor a note has or a link Topic Post's
// plain text note, with the word count or the note's length and the Done that saves and leaves the editor
import type { fetchTopicPostLinkPreview, saveTopicPost } from "@carlnotes/client/topicPostClient"
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import {
	isTopicPostComplete,
	TOPIC_POST_LINK_URL_MAX_CHARS,
	TOPIC_POST_TITLE_MAX_CHARS,
	type TopicPostResponse,
} from "@carlnotes/contracts/topicPosts"
import { type ComponentType, type PropsWithChildren, type ReactNode, type RefObject, useRef, useState } from "react"
import { type RichTextEditorInputProps, useRichTextEditor } from "../hooks/useRichTextEditor"
import { type PickedBodyImage, useTopicPostBodyImageUpload } from "../hooks/useTopicPostBodyImageUpload"
import { useTopicPostLink } from "../hooks/useTopicPostLink"
import { useTopicPostSave } from "../hooks/useTopicPostSave"
import { toLinkCardPreview, toTopicPostNoteLengthLabel } from "../lib/linkTopicPosts"
import type { NoteFormatState } from "../lib/noteFormats"
import { NOTE_SAVE_STATUS_LABELS } from "../lib/noteLabels"
import {
	toApiBodyImageHtml,
	toBlockImageHtml,
	toBodyImageSizes,
	toSiteBodyImageHtml,
	toStoredSizeImageHtml,
	toWidthLimitedImageHtml,
} from "../lib/topicPostBodyHtml"
import {
	isEmptyTopicPostDraft,
	TOPIC_POST_LABELS,
	toTopicPostWordCount,
	toTopicPostWordCountLabel,
} from "../lib/topicPosts"
import { isLinkTopicPostRejection, toTopicPostFailureMessage } from "../lib/topicPostWriteFailures"
import { useVisitAction, visitAction } from "../lib/visitActions"
import type { NoteToolbarProps } from "./NoteToolbar"
import type { NoteEditorInstance } from "./NoteViewer"

// the Topic Post, what Done does after the last save, and how a failure is shown
export type TopicPostEditorProps = {
	topicPost: TopicPostResponse
	onDone: () => void
	onError: (message: string) => void
	// the save and link preview requests. a story passes fakes
	saveTopicPostDraft?: typeof saveTopicPost
	fetchLinkPreview?: typeof fetchTopicPostLinkPreview
}

// the controls only a Topic Post's toolbar has: the Image button with the uploads on their way, the alignment of the
// paragraphs at the caret or of the selected image, the code block's language while the caret is in one, and the
// selected image's alt text
export type TopicPostBodyControlsProps = {
	editorRef: RefObject<NoteEditorInstance | null>
	formatState: NoteFormatState | null
	previewUris: string[]
	isImageBlocked: boolean
	onPickImages: (images: PickedBodyImage[]) => void
	codeBlockLanguage: string | null
	isCodeBlockActive: boolean
	// the selected image's alt text, or null while no image is selected
	imageAlt: string | null
}

// where each app places the editor's parts: the header, the title, the link field with its card under it, the
// toolbar, the body, and the footer. a published written Topic Post has no link field, and link mode has no toolbar. a
// new draft's form choice shows the link field in a card of its own, then or, then the written form's card
export type TopicPostEditorLayoutProps = PropsWithChildren<{
	header: ReactNode
	formChoice: TopicPostFormChoice | null
	titleInput: ReactNode
	linkInput: ReactNode
	linkCard: ReactNode
	toolbar: ReactNode
	footer: ReactNode
	editorRef: RefObject<NoteEditorInstance | null>
}>

// a new draft's two forms: the link form's heading, the word between the cards, and the written card's heading
type TopicPostFormChoice = { linkFormHeading: string; orLabel: string; writtenHeading: string }

// the link field: its value, label, placeholder, and longest url, and its clear button with its label. a kept link has
// none
export type TopicPostLinkInputProps = {
	value: string
	label: string
	placeholder: string
	maxLength: number
	clearLabel: string
	onChange: (value: string) => void
	onClear: (() => void) | null
}

// the card of the saved link
export type TopicPostLinkCardProps = { linkPreview: ChatLinkPreview }

// a link Topic Post's plain text note, with its label and placeholder
export type TopicPostNoteInputProps = {
	value: string
	label: string
	placeholder: string
	onChange: (noteText: string) => void
}

// the title's input, limited to the longest title
export type TopicPostTitleInputProps = {
	value: string
	label: string
	placeholder: string
	maxLength: number
	onChange: (title: string) => void
}

// the header: the editor's title, and its Done, which saves what waits and closes the editor
export type TopicPostEditorHeaderProps = {
	title: string
	doneLabel: string
	isDoneDisabled: boolean
	onDone: () => void
}

// the footer: the word count or a link Topic Post's note length, whether the Topic Post may publish, and where the save
// stands
export type TopicPostEditorFooterProps = {
	lengthLabel: string
	isComplete: boolean
	saveStatusLabel: string
}

// each app's elements: the layout, the link field, the link card, the title's input, the rich text input and toolbar a
// note has, the Topic Post's own toolbar controls, a link Topic Post's note input, the header, and the footer
export type TopicPostEditorElements = {
	Layout: ComponentType<TopicPostEditorLayoutProps>
	Header: ComponentType<TopicPostEditorHeaderProps>
	LinkInput: ComponentType<TopicPostLinkInputProps>
	LinkCard: ComponentType<TopicPostLinkCardProps>
	NoteInput: ComponentType<TopicPostNoteInputProps>
	TitleInput: ComponentType<TopicPostTitleInputProps>
	Input: ComponentType<RichTextEditorInputProps>
	Toolbar: ComponentType<NoteToolbarProps>
	BodyControls: ComponentType<TopicPostBodyControlsProps>
	Footer: ComponentType<TopicPostEditorFooterProps>
}

// the editor's heading: Edit post for a published Topic Post, and New post for a draft
function toTopicPostEditorTitle(topicPost: TopicPostResponse): string {
	return topicPost.publishedAt ? TOPIC_POST_LABELS.edit : TOPIC_POST_LABELS.newTopicPost
}

/**
 * Edits a Topic Post's title and body, or a link Topic Post's link and note, with a save as its author types. Done
 * saves what waits and closes the editor.
 */
export function TopicPostEditor({
	topicPost,
	onDone,
	onError,
	saveTopicPostDraft,
	fetchLinkPreview,
	appendImage,
	keepLostHtml,
	imageWidthLimit,
	elements: { Layout, Header, LinkInput, LinkCard, NoteInput, TitleInput, Input, Toolbar, BodyControls, Footer },
}: TopicPostEditorProps & {
	elements: TopicPostEditorElements
	// how the platform puts a local image's bytes in an upload's form
	appendImage: (body: FormData, image: PickedBodyImage) => Promise<void>
	// what a platform's editor drops from the body, put back from the body before the edit
	keepLostHtml?: (previousHtml: string, editedHtml: string) => string
	// the widest a platform's editor that draws an image at its stored size shows one. a save puts the stored size back
	imageWidthLimit?: number
}) {
	// the body the rich text input opens on, with each image on its own line, its word count, and whether Done's save is
	// on its way. a return to written mode opens it on the note
	useVisitAction("visit_topic_post_editor_opened", topicPost.id, { kind: toTopicPostKind(topicPost.kind) })
	const [initialHtml] = useState(() => toEditorHtml(topicPost.html, imageWidthLimit))
	const [writtenHtml, setWrittenHtml] = useState(initialHtml)
	const [wordCount, setWordCount] = useState(topicPost.wordCount)
	const [isDoneSaving, setIsDoneSaving] = useState(false)

	// the save. a rejected link puts back the link the server holds
	const topicPostSave = useTopicPostSave({
		topicPost,
		saveTopicPostDraft,
		onSaveError: (topicPostWriteFailure, failedLinkUrl) => {
			if (isLinkTopicPostRejection(topicPostWriteFailure)) {
				topicPostLink.restoreSavedLink(failedLinkUrl)
			}
			onError(toTopicPostFailureMessage(topicPostWriteFailure, TOPIC_POST_LABELS.saveError))
		},
	})

	// the body as last kept at its site paths, from which a platform's editor's losses come back, and each image's
	// stored size by its path, which a save puts back over the size an editor with an image width limit shows
	const previousHtmlRef = useRef(topicPost.html)
	const storedImageSizesRef = useRef(toBodyImageSizes(topicPost.html))
	const keepEditedHtml = (editedHtml: string): string => {
		const siteHtml = imageWidthLimit
			? toStoredSizeImageHtml(toSiteBodyImageHtml(editedHtml), storedImageSizesRef.current)
			: toSiteBodyImageHtml(editedHtml)
		previousHtmlRef.current = keepLostHtml ? keepLostHtml(previousHtmlRef.current, siteHtml) : siteHtml
		return previousHtmlRef.current
	}

	// the editor, whose own rendering of the stored body is the saved one
	const { editorRef, toolbarProps, inputProps } = useRichTextEditor({
		initialHtml,
		onBaselineHtml: (html) => topicPostSave.setSavedHtml(keepEditedHtml(html)),
		onChangeHtml: (editedHtml) => {
			const html = keepEditedHtml(editedHtml)
			setWordCount(toTopicPostWordCount(html))
			topicPostSave.scheduleHtml(html)
		},
	})
	const { formatState } = toolbarProps

	// the body's image uploads, from the Image button and from a paste
	const bodyImageUpload = useTopicPostBodyImageUpload({
		topicPostId: topicPost.id,
		editorRef,
		selection: toolbarProps.selection,
		appendImage,
		onError,
		imageWidthLimit,
		onImageStored: (path, size) => storedImageSizesRef.current.set(path, size),
	})

	// open the rich text input on a body as it was last kept, with its word count
	const openWrittenHtml = (html: string): void => {
		previousHtmlRef.current = html
		setWrittenHtml(toEditorHtml(html, imageWidthLimit))
		setWordCount(toTopicPostWordCount(html))
	}

	// a new draft's form is kept once its first save goes through
	const [isNewDraft] = useState(() => isEmptyTopicPostDraft(topicPost))
	const isFormKept = !isNewDraft || topicPostSave.hasSaved

	// the link field, the note, and the card. a return to written mode opens the rich text input on the note
	const topicPostLink = useTopicPostLink({
		topicPost,
		topicPostSave,
		fetchLinkPreview,
		readWrittenHtml: () => previousHtmlRef.current,
		onReturnToWrittenMode: openWrittenHtml,
		isFormKept,
	})

	// a new draft shows both forms until a save keeps one, or a link moves it to the link form
	const { isLinkMode, linkPreview } = topicPostLink
	const isFormChoiceShown = !isFormKept && !isLinkMode

	// whether the Topic Post may publish: a title and the fewest words, or a title, a link, and a note within its limit
	const isComplete = isTopicPostComplete(
		isLinkMode
			? { kind: "link", title: topicPostSave.title, linkUrl: topicPostLink.linkUrl, noteText: topicPostLink.noteText }
			: { kind: "written", title: topicPostSave.title, wordCount },
	)

	// save what waits, then leave the editor. a failed save keeps the editor open
	async function handleDone(): Promise<void> {
		visitAction("visit_editor_action", { action: "done" })
		setIsDoneSaving(true)
		try {
			if (await topicPostSave.saveNow()) {
				onDone()
			}
		} finally {
			setIsDoneSaving(false)
		}
	}

	return (
		<Layout
			editorRef={editorRef}
			formChoice={
				isFormChoiceShown
					? {
							linkFormHeading: TOPIC_POST_LABELS.linkFormHeading,
							orLabel: TOPIC_POST_LABELS.formChoiceOr,
							writtenHeading: TOPIC_POST_LABELS.writtenFormHeading,
						}
					: null
			}
			header={
				<Header
					title={toTopicPostEditorTitle(topicPost)}
					doneLabel={TOPIC_POST_LABELS.done}
					isDoneDisabled={isDoneSaving}
					onDone={() => void handleDone()}
				/>
			}
			linkInput={
				topicPostLink.isLinkFieldShown && (
					<LinkInput
						value={topicPostLink.linkFieldValue}
						label={TOPIC_POST_LABELS.linkLabel}
						placeholder={TOPIC_POST_LABELS.linkPlaceholder}
						maxLength={TOPIC_POST_LINK_URL_MAX_CHARS}
						clearLabel={TOPIC_POST_LABELS.clearLink}
						onChange={topicPostLink.changeLinkField}
						onClear={topicPostLink.isLinkClearable ? topicPostLink.clearLink : null}
					/>
				)
			}
			linkCard={isLinkMode && linkPreview && <LinkCard linkPreview={toLinkCardPreview(linkPreview)} />}
			titleInput={
				<TitleInput
					value={topicPostSave.title}
					label={TOPIC_POST_LABELS.titleLabel}
					placeholder={TOPIC_POST_LABELS.titlePlaceholder}
					maxLength={TOPIC_POST_TITLE_MAX_CHARS}
					onChange={topicPostSave.setTitle}
				/>
			}
			toolbar={
				!isLinkMode && (
					<Toolbar {...toolbarProps}>
						<BodyControls
							editorRef={editorRef}
							formatState={formatState}
							previewUris={bodyImageUpload.previewUris}
							isImageBlocked={formatState?.image?.isBlocking ?? false}
							onPickImages={bodyImageUpload.uploadImages}
							codeBlockLanguage={formatState?.codeBlock?.language ?? null}
							isCodeBlockActive={formatState?.codeBlock?.isActive ?? false}
							imageAlt={formatState?.image?.isActive ? (formatState.image.alt ?? "") : null}
						/>
					</Toolbar>
				)
			}
			footer={
				<Footer
					lengthLabel={
						isLinkMode
							? toTopicPostNoteLengthLabel(topicPostLink.noteText.trim().length)
							: toTopicPostWordCountLabel(wordCount)
					}
					isComplete={isComplete}
					saveStatusLabel={NOTE_SAVE_STATUS_LABELS[topicPostSave.status]}
				/>
			}
		>
			{isLinkMode ? (
				<NoteInput
					value={topicPostLink.noteText}
					label={TOPIC_POST_LABELS.noteHeading}
					placeholder={TOPIC_POST_LABELS.notePlaceholder}
					onChange={topicPostLink.changeNote}
				/>
			) : (
				<Input
					{...inputProps}
					defaultValue={writtenHtml}
					placeholder={TOPIC_POST_LABELS.bodyPlaceholder}
					onPasteImages={bodyImageUpload.uploadImages}
				/>
			)}
		</Layout>
	)
}

// a stored body as the editor opens it: each image on its own line, at the api's origin, and no wider than the
// editor's image width limit if it has one
function toEditorHtml(html: string, imageWidthLimit: number | undefined): string {
	const editorHtml = toBlockImageHtml(toApiBodyImageHtml(html))
	return imageWidthLimit ? toWidthLimitedImageHtml(editorHtml, imageWidthLimit) : editorHtml
}

function toTopicPostKind(topicPostKind: TopicPostResponse["kind"]): string {
	return topicPostKind ?? "written"
}
