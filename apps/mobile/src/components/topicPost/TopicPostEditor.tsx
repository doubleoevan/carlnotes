// the app's Topic Post editor: the shared editor over the note's rich text input and toolbar, with the title at the top
// of the body's card over the link field and its card, and the word count below

import { appendNativeFilePart, showClientError } from "@carlnotes/client/apiClient"
import {
	TopicPostEditor as SharedTopicPostEditor,
	type TopicPostEditorElements,
	type TopicPostEditorFooterProps,
	type TopicPostEditorHeaderProps,
	type TopicPostEditorLayoutProps,
	type TopicPostEditorProps,
	type TopicPostLinkInputProps,
	type TopicPostNoteInputProps,
	type TopicPostTitleInputProps,
} from "@carlnotes/core/components/TopicPostEditor"
import type { PickedBodyImage } from "@carlnotes/core/hooks/useTopicPostBodyImageUpload"
import { TOPIC_POST_NOTE_MAX_LINES } from "@carlnotes/core/lib/linkTopicPosts"
import { toHtmlWithKeptAttributes } from "@carlnotes/core/lib/topicPostBodyHtml"
import { cn } from "@carlnotes/nightshift/classNames"
import { SquarePen } from "lucide-react-native"
import { useState } from "react"
import { TextInput, useWindowDimensions, View } from "react-native"
import { InputClearButton } from "@/components/common/InputClearButton"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { OrDivider } from "@/components/common/OrDivider"
import { PageHeading } from "@/components/layout/PageScreen"
import { NoteInput } from "@/components/note/NoteEditor"
import { NOTE_BODY_CARD_INSET, NoteBodyScroll, NoteKeyboardDoneButton } from "@/components/note/NoteLayout"
import { BorderlessNoteToolbar } from "@/components/note/NoteToolbar"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { useIsKeyboardVisible } from "@/hooks/useIsKeyboardVisible"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { CARD_CLASS } from "@/sectionClasses"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { TopicPostBodyControls } from "./TopicPostBodyControls"

// the caret at the link's start, which keeps an unfocused field scrolled to the link's start
const LINK_START_SELECTION = { start: 0, end: 0 }

// the app's elements: the editor's screen layout, the link field, its card, a link Topic Post's note, the title input,
// the note's own rich text input and toolbar, the Topic Post's own toolbar controls, and the footer with the save
const TOPIC_POST_EDITOR_ELEMENTS: TopicPostEditorElements = {
	Layout: TopicPostEditorLayout,
	Header: TopicPostEditorHeader,
	LinkInput: TopicPostLinkInput,
	LinkCard: LinkPreviewCard,
	NoteInput: TopicPostNoteInput,
	TitleInput: TopicPostTitleInput,
	Input: NoteInput,
	Toolbar: BorderlessNoteToolbar,
	BodyControls: TopicPostBodyControls,
	Footer: TopicPostEditorFooter,
}

/**
 * Adapts the shared Topic Post editor to the native input and the app's error notice. The native input draws an image
 * at its stored size, so the editor opens once the body's width is measured and shows each image no wider than it.
 */
export function TopicPostEditor(props: Omit<TopicPostEditorProps, "onError">) {
	const [editorWidth, setEditorWidth] = useState<number | null>(null)
	return (
		<View className="min-h-0 flex-1" onLayout={(event) => setEditorWidth(event.nativeEvent.layout.width)}>
			{editorWidth !== null && (
				<SharedTopicPostEditor
					{...props}
					onError={showClientError}
					elements={TOPIC_POST_EDITOR_ELEMENTS}
					appendImage={appendBodyImage}
					keepLostHtml={toHtmlWithKeptAttributes}
					imageWidthLimit={editorWidth - NOTE_BODY_CARD_INSET}
				/>
			)}
		</View>
	)
}

// a picked or pasted image as a native file part, read from its local uri
async function appendBodyImage(body: FormData, image: PickedBodyImage): Promise<void> {
	appendNativeFilePart(body, "image", { uri: image.uri, name: "image", type: image.type })
}

// the header, then the bounded card with the title, then the link field and its card over a divider, then the
// toolbar, and the body under them, then the footer. link mode has no toolbar. an open keyboard hides the footer and
// shows its own dismissal. a new draft's form choice puts the link field in the link form's own card, then or, over
// the written card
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
	const isKeyboardVisible = useIsKeyboardVisible()
	return (
		<View className="min-h-0 flex-1">
			{header}
			<NoteBodyScroll
				notice={
					formChoice && (
						<View className="mb-4 gap-4">
							<View className={cn(CARD_CLASS, "gap-3")}>
								<Text accessibilityRole="header" className={FORM_HEADING_CLASS}>
									{formChoice.linkFormHeading}
								</Text>
								{linkInput}
							</View>
							<OrDivider label={formChoice.orLabel} isEmphasized />
						</View>
					)
				}
				header={
					<View className="gap-4">
						{formChoice && (
							<Text accessibilityRole="header" className={FORM_HEADING_CLASS}>
								{formChoice.writtenHeading}
							</Text>
						)}
						{titleInput}
						{linkInput && !formChoice && (
							<View className="gap-3 border-t border-border pt-4">
								{linkInput}
								{linkCard}
							</View>
						)}
						{toolbar && <View className="border-b border-border pb-2">{toolbar}</View>}
					</View>
				}
			>
				{children}
			</NoteBodyScroll>
			{!isKeyboardVisible && footer}
			<NoteKeyboardDoneButton editorRef={editorRef} />
		</View>
	)
}

// a form's centered heading in the display font
const FORM_HEADING_CLASS = "text-center font-display text-xl"

// the link field, named by its label for a screen reader, with the clear button at its right while it holds a value. a
// kept link has none. out of focus the field shows the link's start, as the web's does, instead of the end Android
// scrolls to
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
	const [isFocused, setIsFocused] = useState(false)
	return (
		<View>
			<SessionTextInput
				label={label}
				isLabelVisible={false}
				value={value}
				placeholder={placeholder}
				maxLength={maxLength}
				onChangeText={onChange}
				onFocus={() => setIsFocused(true)}
				onBlur={() => setIsFocused(false)}
				selection={isFocused ? undefined : LINK_START_SELECTION}
				keyboardType="url"
				textContentType="URL"
				className={cn(isClearShown && "pr-11")}
			/>
			{isClearShown && (
				<View className="absolute right-0 bottom-0 h-11 justify-center">
					<InputClearButton label={clearLabel} onClear={onClear} />
				</View>
			)}
		</View>
	)
}

// a link Topic Post's note in the body's place, a borderless multiline input in the title input's style that opens a
// few lines tall and grows with what is typed
function TopicPostNoteInput({ value, label, placeholder, onChange }: TopicPostNoteInputProps) {
	// grow to the note's line limit at the reader's text size, then scroll
	const { fontScale } = useWindowDimensions()
	const bodyStyle = toTypeRoleStyle("body")
	const maxHeight = (bodyStyle.lineHeight ?? 0) * fontScale * TOPIC_POST_NOTE_MAX_LINES
	return (
		<TextInput
			accessibilityLabel={label}
			value={value}
			placeholder={placeholder}
			onChangeText={onChange}
			allowFontScaling
			multiline
			textAlignVertical="top"
			style={[bodyStyle, { maxHeight }]}
			className="min-h-12 p-0 text-card-foreground"
		/>
	)
}

// the title in the display font at the top of the body's card, limited to the longest title
function TopicPostTitleInput({ value, label, placeholder, maxLength, onChange }: TopicPostTitleInputProps) {
	return (
		<TextInput
			accessibilityLabel={label}
			value={value}
			placeholder={placeholder}
			maxLength={maxLength}
			onChangeText={onChange}
			allowFontScaling
			multiline
			className="min-h-12 p-0 font-display text-2xl text-card-foreground"
		/>
	)
}

// the editor's title with its icon at the left and the highlighted Done at the right, as a screen's heading
function TopicPostEditorHeader({ title, doneLabel, isDoneDisabled, onDone }: TopicPostEditorHeaderProps) {
	return (
		<View className="mb-4">
			<PageHeading
				title={title}
				icon={SquarePen}
				action={
					<Button
						className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
						accessibilityLabel={doneLabel}
						disabled={isDoneDisabled}
						onPress={onDone}
					>
						<Text>{doneLabel}</Text>
					</Button>
				}
			/>
		</View>
	)
}

// the word count or the note's length, then where the save stands
function TopicPostEditorFooter({ lengthLabel, isComplete, saveStatusLabel }: TopicPostEditorFooterProps) {
	return (
		<Text accessibilityLiveRegion="polite" className="pt-2 text-sm text-muted-foreground">
			<Text className={cn("text-sm", isComplete ? "text-muted-foreground" : "font-medium text-foreground")}>
				{lengthLabel}
			</Text>
			{` · ${saveStatusLabel}`}
		</Text>
	)
}
