// the web's Topic Post editor: the shared editor over the note's rich text input and toolbar, with the title at the top
// of the body's card over the link field and its card, and the word count below

import {
	TopicPostEditor as SharedTopicPostEditor,
	type TopicPostEditorElements,
	type TopicPostEditorFooterProps,
	type TopicPostEditorHeaderProps,
	type TopicPostEditorLayoutProps,
	type TopicPostEditorProps,
	type TopicPostLinkCardProps,
	type TopicPostLinkInputProps,
	type TopicPostNoteInputProps,
	type TopicPostTitleInputProps,
} from "@carlnotes/core/components/TopicPostEditor"
import type { PickedBodyImage } from "@carlnotes/core/hooks/useTopicPostBodyImageUpload"
import { TOPIC_POST_NOTE_MAX_LINES } from "@carlnotes/core/lib/linkTopicPosts"
import { cn } from "@carlnotes/nightshift/classNames"
import { SquarePen } from "lucide-react"
import { useEffect } from "react"
import { toast } from "sonner"
import { InputClearButton } from "@/components/common/InputClearButton"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { OrDivider } from "@/components/common/OrDivider"
import { NoteInput } from "@/components/note/NoteEditor"
import { BorderlessNoteToolbar } from "@/components/note/NoteToolbar"
import { CODE_BLOCK_COLORS_CLASS } from "@/components/note/noteStyle"
import { Button } from "@/components/primitives/button"
import { Input } from "@/components/primitives/input"
import { Textarea } from "@/components/primitives/textarea"
import { hasColoredCodeBlock, loadEditorCodeBlockColors } from "@/hooks/useCodeBlockColors"
import {
	CARD_CLASS,
	FULL_WIDTH_LINK_PREVIEW_CLASS,
	HIGHLIGHTED_PAGE_BUTTON_CLASS,
	PAGE_HEADER_CLASS,
	PAGE_TITLE_CLASS,
} from "@/lib/styleClasses"
import { TopicPostBodyControls } from "./TopicPostBodyControls"

// keep platform elements stable so typing never remounts the editor
const ELEMENTS: TopicPostEditorElements = {
	Layout: TopicPostEditorLayout,
	Header: TopicPostEditorHeader,
	LinkInput: TopicPostLinkInput,
	LinkCard: TopicPostLinkCard,
	NoteInput: TopicPostNoteInput,
	TitleInput: TopicPostTitleInput,
	Input: NoteInput,
	Toolbar: BorderlessNoteToolbar,
	BodyControls: TopicPostBodyControls,
	Footer: TopicPostEditorFooter,
}

/**
 * Adapts the shared Topic Post editor to browser input and toast feedback.
 */
export function TopicPostEditor(props: Omit<TopicPostEditorProps, "onError">) {
	// a body that opens with a code block to color loads the highlighter that colors the editor's code blocks
	const { html } = props.topicPost
	useEffect(() => {
		if (hasColoredCodeBlock(html)) {
			loadEditorCodeBlockColors()
		}
	}, [html])
	return <SharedTopicPostEditor {...props} onError={toast.error} elements={ELEMENTS} appendImage={appendBodyImage} />
}

// a picked or pasted image's bytes, read from the local blob url its preview shows
async function appendBodyImage(body: FormData, image: PickedBodyImage): Promise<void> {
	const response = await fetch(image.uri)
	body.append("image", await response.blob())
}

// the header, then one page card with the title, the link field and its card, and the toolbar, each over a divider,
// and the body under them, then the footer. the toolbar stays at the top of the window while the body scrolls under
// it. link mode has no toolbar, and its short note leaves out the body's tall area. a press on the body's area outside
// the text focuses the body. a new draft's form choice puts the link field in the link form's card, then or, over the
// written card
function TopicPostEditorLayout({
	header,
	formChoice,
	titleInput,
	linkInput,
	linkCard,
	toolbar,
	footer,
	editorRef,
	children,
}: TopicPostEditorLayoutProps) {
	return (
		<div className="flex flex-col gap-4 pb-4">
			{header}
			{/* the link form's card and the word between the two forms */}
			{formChoice && (
				<>
					<div className={cn(CARD_CLASS, "flex flex-col gap-3 sm:px-6")}>
						<h2 className={FORM_HEADING_CLASS}>{formChoice.linkFormHeading}</h2>
						{linkInput}
					</div>
					<OrDivider label={formChoice.orLabel} isEmphasized />
				</>
			)}
			<div className={cn(CARD_CLASS, "p-0")}>
				{formChoice && <h2 className={cn(FORM_HEADING_CLASS, "px-4 pt-4 sm:px-6")}>{formChoice.writtenHeading}</h2>}
				<div className="border-b px-4 py-4 sm:px-6">{titleInput}</div>
				{linkInput && !formChoice && (
					<div className="flex flex-col gap-3 border-b px-4 py-4 sm:px-6">
						{linkInput}
						{linkCard}
					</div>
				)}
				{toolbar && <div className="bg-card sticky top-0 z-20 border-b px-4 py-2 sm:px-6">{toolbar}</div>}
				<div
					onPointerDown={(event) => {
						if (!(event.target as HTMLElement).closest(".eti-editor")) {
							editorRef.current?.focus()
						}
					}}
					className={cn("py-4", toolbar && "min-h-80 sm:py-6", CODE_BLOCK_COLORS_CLASS)}
				>
					{children}
				</div>
			</div>
			{footer}
		</div>
	)
}

// a form's centered heading in the display font
const FORM_HEADING_CLASS = "font-display text-center text-xl"

// the link field, named by its label for a screen reader, with the search bar's clear button at its right while it
// holds a value. a kept link has none
function TopicPostLinkInput({
	value,
	label,
	placeholder,
	maxLength,
	clearLabel,
	onChange,
	onClear,
}: TopicPostLinkInputProps) {
	const isClearShown = onClear !== null && value !== ""
	return (
		<div className="relative">
			<Input
				aria-label={label}
				type="url"
				inputMode="url"
				value={value}
				placeholder={placeholder}
				maxLength={maxLength}
				onChange={(event) => onChange(event.target.value)}
				className={cn(isClearShown && "pr-10")}
			/>
			{isClearShown && (
				<div className="absolute inset-y-0 right-0.5 flex items-center">
					<InputClearButton label={clearLabel} onClear={onClear} />
				</div>
			)}
		</div>
	)
}

// the saved link's card at the field's width
function TopicPostLinkCard({ linkPreview }: TopicPostLinkCardProps) {
	return <LinkPreviewCard linkPreview={linkPreview} className={cn("mt-0", FULL_WIDTH_LINK_PREVIEW_CLASS)} />
}

// a link Topic Post's note in the body's place, a borderless text area at the body's gaps that opens a few lines tall
// and grows with what is typed
function TopicPostNoteInput({ value, label, placeholder, onChange }: TopicPostNoteInputProps) {
	return (
		<Textarea
			aria-label={label}
			value={value}
			placeholder={placeholder}
			onChange={(event) => onChange(event.target.value)}
			style={{ maxHeight: `${TOPIC_POST_NOTE_MAX_LINES}lh` }}
			className="min-h-12 resize-none overflow-y-auto rounded-none border-0 bg-transparent px-4 py-0 shadow-none focus-visible:ring-0 sm:px-6"
		/>
	)
}

// the title in the display font at the top of the body's card, limited to the longest title, at a line height that
// holds the font's descenders
function TopicPostTitleInput({ value, label, placeholder, maxLength, onChange }: TopicPostTitleInputProps) {
	return (
		<input
			aria-label={label}
			value={value}
			placeholder={placeholder}
			maxLength={maxLength}
			onChange={(event) => onChange(event.target.value)}
			className="font-display text-card-foreground placeholder:text-muted-foreground w-full bg-transparent text-2xl leading-normal outline-none sm:text-3xl sm:leading-normal"
		/>
	)
}

// the editor's title with its icon at the left and the highlighted Done at the right, as a page's titled header
function TopicPostEditorHeader({ title, doneLabel, isDoneDisabled, onDone }: TopicPostEditorHeaderProps) {
	return (
		<div className={PAGE_HEADER_CLASS}>
			<h1 className={PAGE_TITLE_CLASS}>
				<SquarePen className="size-6" />
				{title}
			</h1>
			<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} disabled={isDoneDisabled} onClick={onDone}>
				{doneLabel}
			</Button>
		</div>
	)
}

// the word count or the note's length, then where the save stands
function TopicPostEditorFooter({ lengthLabel, isComplete, saveStatusLabel }: TopicPostEditorFooterProps) {
	return (
		<p className="text-muted-foreground text-sm" aria-live="polite">
			<span className={cn(!isComplete && "text-foreground font-medium")}>{lengthLabel}</span>
			{` · ${saveStatusLabel}`}
		</p>
	)
}
