// the shared Topic Post editor's link mode, drawn with stub elements: a new draft's pasted link saves and loads its
// card and title, a partial url and a url in the body stay written, a saved form is kept, a rejected link returns to
// written mode, a published written Topic Post has no link field, and a changed link's old card leaves until the new
// one loads

import { afterEach, expect, test } from "bun:test"
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import type { TopicPostSavePayload, TopicPostSaveResult } from "@carlnotes/contracts/topicPosts"
import {
	TopicPostEditor,
	type TopicPostEditorElements,
	type TopicPostLinkInputProps,
	type TopicPostTitleInputProps,
} from "@carlnotes/core/components/TopicPostEditor"
import type { RichTextEditorInputProps } from "@carlnotes/core/hooks/useRichTextEditor"
import { TOPIC_POST_NEW_DRAFT_STORY, TOPIC_POST_SHORT_DRAFT_STORY } from "@carlnotes/core/lib/topicPostStories"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// each test closes its mounted React environment
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const close of cleanups.splice(0)) {
		await close()
	}
})

// the article's card the preview request returns
const ARTICLE_LINK_PREVIEW: ChatLinkPreview = {
	url: "https://example.com/essay",
	title: "Why flat burrs suit light roasts",
	description: "A year of side by side shots.",
	imagePath: "/api/link-preview-images/essay.webp",
	faviconPath: "/api/favicons/example.com",
	youtubeVideoId: null,
}

// the latest props the stub title, link field, and rich text input got, which the tests call as an author would
let titleInputProps: TopicPostTitleInputProps | null = null
let linkInputProps: TopicPostLinkInputProps | null = null
let richTextInputProps: RichTextEditorInputProps | null = null

// stubs that draw each part as plain markup the tests read
const STUB_ELEMENTS: TopicPostEditorElements = {
	Layout: ({ header, titleInput, linkInput, linkCard, toolbar, footer, children }) => (
		<div>
			{header}
			{titleInput}
			{linkInput}
			{linkCard}
			{toolbar}
			{children}
			{footer}
		</div>
	),
	Header: ({ title }) => <h1>{title}</h1>,
	LinkInput: (props) => {
		linkInputProps = props
		return <div data-link-input={props.value} data-clearable={props.onClear !== null} />
	},
	LinkCard: ({ linkPreview }) => <div data-link-card={linkPreview.title ?? ""} />,
	NoteInput: ({ value }) => <div data-note-input={value} />,
	TitleInput: (props) => {
		titleInputProps = props
		return <div data-title-input={props.value} />
	},
	Input: (props) => {
		richTextInputProps = props
		return <div data-rich-input={props.defaultValue} />
	},
	Toolbar: () => <div data-toolbar />,
	BodyControls: () => null,
	Footer: ({ lengthLabel, isComplete }) => <div data-footer={lengthLabel} data-complete={isComplete} />,
}

// mount the editor on a Topic Post, with saves the test records and the preview reads it picks
async function renderLinkEditor({
	topicPost = TOPIC_POST_NEW_DRAFT_STORY,
	saveResults = [],
	fetchLinkPreview = async () => ARTICLE_LINK_PREVIEW,
}: {
	topicPost?: typeof TOPIC_POST_SHORT_DRAFT_STORY
	saveResults?: TopicPostSaveResult[]
	fetchLinkPreview?: () => Promise<ChatLinkPreview>
} = {}): Promise<{
	container: HTMLElement
	savePayloads: TopicPostSavePayload[]
	errors: string[]
}> {
	const savePayloads: TopicPostSavePayload[] = []
	const errors: string[] = []
	const harness = await renderTestHook(
		() => null,
		() => (
			<TopicPostEditor
				topicPost={topicPost}
				onDone={() => {}}
				onError={(message) => errors.push(message)}
				saveTopicPostDraft={async (_topicPostId, topicPostSavePayload) => {
					savePayloads.push(topicPostSavePayload)
					return saveResults.shift() ?? { status: "saved", version: topicPostSavePayload.version + 1 }
				}}
				fetchLinkPreview={fetchLinkPreview}
				appendImage={async () => {}}
				elements={STUB_ELEMENTS}
			/>
		),
	)
	cleanups.push(harness.close)
	return { container: harness.container, savePayloads, errors }
}

// type into the link field as an author would
async function changeLinkField(value: string): Promise<void> {
	await act(async () => linkInputProps?.onChange(value))
}

// the attribute a stub element shows, or null if the element is not drawn
function readStub(container: HTMLElement, attribute: string): string | null {
	return container.querySelector(`[${attribute}]`)?.getAttribute(attribute) ?? null
}

test("a pasted link hides the toolbar, saves the link, and fills the card and the empty title", async () => {
	const { container, savePayloads } = await renderLinkEditor()
	await changeLinkField("https://example.com/essay")

	// the editor is in link mode at once, with the body's text as the note
	expect(readStub(container, "data-toolbar")).toBeNull()
	expect(readStub(container, "data-rich-input")).toBeNull()
	expect(readStub(container, "data-note-input")).not.toBeNull()

	// the save goes out as a link Topic Post, then the card loads and the title takes the page's title
	await waitForHook(() => readStub(container, "data-link-card") !== null)
	expect(savePayloads[0]).toMatchObject({ kind: "link", linkUrl: "https://example.com/essay" })
	expect(readStub(container, "data-link-card")).toBe(ARTICLE_LINK_PREVIEW.title)
	expect(readStub(container, "data-title-input")).toBe(ARTICLE_LINK_PREVIEW.title)
})

test("a title the author wrote is kept when the card loads", async () => {
	const { container } = await renderLinkEditor()
	await act(async () => titleInputProps?.onChange("My take"))
	await changeLinkField("https://example.com/essay")
	await waitForHook(() => readStub(container, "data-link-card") !== null)
	expect(readStub(container, "data-title-input")).toBe("My take")
})

test("typing that is not yet a url stays written and saves nothing", async () => {
	const { container, savePayloads } = await renderLinkEditor()
	await changeLinkField("example")
	expect(readStub(container, "data-toolbar")).not.toBeNull()
	expect(readStub(container, "data-link-input")).toBe("example")
	await act(() => Bun.sleep(1100))
	expect(savePayloads).toEqual([])
})

test("a new draft's link clears with the clear button until its save keeps the link form", async () => {
	const { container, savePayloads } = await renderLinkEditor()
	await changeLinkField("https://example.com/essay")
	expect(readStub(container, "data-clearable")).toBe("true")

	// the save keeps the link, and its field loses the clear button
	await waitForHook(() => savePayloads.length === 1)
	await waitForHook(() => readStub(container, "data-clearable") === "false")
	expect(readStub(container, "data-note-input")).not.toBeNull()
})

test("a written draft its author saved before has no link field", async () => {
	const { container } = await renderLinkEditor({ topicPost: TOPIC_POST_SHORT_DRAFT_STORY })
	expect(readStub(container, "data-link-input")).toBeNull()
	expect(readStub(container, "data-toolbar")).not.toBeNull()
})

test("a url pasted into a written body stays a link in the body", async () => {
	const { container, savePayloads } = await renderLinkEditor()

	// the editor's first rendering of the stored body, then the pasted link
	const pastedHtml = '<p><a href="https://example.com/essay">https://example.com/essay</a></p>'
	await act(async () => richTextInputProps?.onChangeHtml(TOPIC_POST_SHORT_DRAFT_STORY.html))
	await act(async () => richTextInputProps?.onChangeHtml(pastedHtml))
	await waitForHook(() => savePayloads.length === 1)
	expect(savePayloads[0]).toMatchObject({ kind: "written", linkUrl: null, html: pastedHtml })
	expect(readStub(container, "data-toolbar")).not.toBeNull()

	// the save keeps the written form, which has no link field
	await waitForHook(() => readStub(container, "data-link-input") === null)
})

test("a link the api cannot open is cleared and the editor returns to written mode", async () => {
	const { container, savePayloads, errors } = await renderLinkEditor({
		saveResults: [{ status: "failed", message: "unusable-link" }],
	})
	await changeLinkField("http://127.0.0.1/admin")
	await waitForHook(() => errors.length === 1)
	expect(errors).toEqual(["Carl can't open this link."])
	expect(readStub(container, "data-link-input")).toBe("")
	expect(readStub(container, "data-toolbar")).not.toBeNull()

	// the server still holds the written draft, so nothing is sent again
	await act(() => Bun.sleep(1100))
	expect(savePayloads).toHaveLength(1)
})

test("a published written Topic Post has no link field, and a published link Topic Post's field has no clear button", async () => {
	// a published written Topic Post
	const publishedAt = "2026-12-01T12:00:00.000Z"
	const writtenEditor = await renderLinkEditor({ topicPost: { ...TOPIC_POST_SHORT_DRAFT_STORY, publishedAt } })
	expect(readStub(writtenEditor.container, "data-link-input")).toBeNull()
	expect(readStub(writtenEditor.container, "data-toolbar")).not.toBeNull()
	await cleanups.pop()?.()

	// a published link Topic Post opens in link mode with its card and a field with no clear button
	const linkEditor = await renderLinkEditor({
		topicPost: {
			...TOPIC_POST_SHORT_DRAFT_STORY,
			publishedAt,
			kind: "link",
			linkUrl: ARTICLE_LINK_PREVIEW.url,
			linkPreview: ARTICLE_LINK_PREVIEW,
			html: "<p>Worth a read.</p>",
		},
	})
	expect(readStub(linkEditor.container, "data-clearable")).toBe("false")
	expect(readStub(linkEditor.container, "data-note-input")).toBe("Worth a read.")
	expect(readStub(linkEditor.container, "data-link-card")).toBe(ARTICLE_LINK_PREVIEW.title)
	expect(readStub(linkEditor.container, "data-footer")).toBe("13 of 500 characters")
})

test("a saved link draft's changed link drops the old card until the new link's card loads", async () => {
	// the new link's card loads only when the test lets it
	const anotherLinkPreview = {
		...ARTICLE_LINK_PREVIEW,
		url: "https://example.com/another-essay",
		title: "Another essay",
	}
	let loadAnotherLinkPreview = (): void => {}
	const { container, savePayloads } = await renderLinkEditor({
		topicPost: {
			...TOPIC_POST_SHORT_DRAFT_STORY,
			kind: "link",
			linkUrl: ARTICLE_LINK_PREVIEW.url,
			linkPreview: ARTICLE_LINK_PREVIEW,
			html: "<p>Worth a read.</p>",
		},
		fetchLinkPreview: () =>
			new Promise((resolve) => {
				loadAnotherLinkPreview = () => resolve(anotherLinkPreview)
			}),
	})
	await changeLinkField(anotherLinkPreview.url)

	// once the new link saves, the old card leaves while the new one loads
	await waitForHook(() => savePayloads.some((savePayload) => savePayload.linkUrl === anotherLinkPreview.url))
	await waitForHook(() => readStub(container, "data-link-card") === null)

	// then the new link's card shows
	await act(async () => loadAnotherLinkPreview())
	await waitForHook(() => readStub(container, "data-link-card") === anotherLinkPreview.title)
})
