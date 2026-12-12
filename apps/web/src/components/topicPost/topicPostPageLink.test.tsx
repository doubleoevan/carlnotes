// the shared Topic Post page's link branch, drawn with stub elements: the order after the header, the image in the
// header alone, a summary not written yet, a take that never came, an empty note, a written Topic Post that renders as
// before, and an article open that counts a Link Click without waiting for it

import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toUrlOnlyLinkPreview } from "@carlnotes/contracts/chat"
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"
import type { TopicPostDiscussionCardElements } from "@carlnotes/core/components/TopicPostDiscussionCard"
import {
	TopicPostPage,
	type TopicPostPageElements,
	type TopicPostTakesProps,
} from "@carlnotes/core/components/TopicPostPage"
import {
	TOPIC_POST_DISCUSSION_STORY,
	TOPIC_POST_LINK_PREVIEW_STORY,
	TOPIC_POST_PUBLISHED_LINK_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import { renderTestHook } from "@/lib/hookTestHarness"

// each test closes its mounted React environment and puts fetch back
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const close of cleanups.splice(0)) {
		await close()
	}
	mock.restore()
})

// a discussion card that marks where the Topic Post Discussion sits
const STUB_DISCUSSION_ELEMENTS: TopicPostDiscussionCardElements = {
	Card: () => <section data-part="discussion" />,
	Row: () => null,
	Controls: () => null,
	PlayButton: () => null,
	Details: () => null,
	Action: () => null,
	Form: () => null,
	Transcript: () => null,
	transcriptTurnElements: { Text: () => null, Strong: () => null },
}

// stubs that draw each part as plain markup the tests read, in the page's order
const STUB_ELEMENTS: TopicPostPageElements = {
	Header: ({ image, title, children }) => (
		<header>
			{image}
			{title}
			{children}
		</header>
	),
	Image: ({ image }) => <img data-part="image" alt="" src={image?.page.url} />,
	Title: ({ children }) => <h1>{children}</h1>,
	MentionBadge: () => null,
	BylineRow: ({ children }) => <div>{children}</div>,
	Byline: ({ label }) => <span data-part="byline">{label}</span>,
	Reactions: () => null,
	DetailsLine: ({ details, children }) => (
		<p data-part="details">
			{details.join(" · ")}
			{children}
		</p>
	),
	discussionElements: STUB_DISCUSSION_ELEMENTS,
	Body: ({ html }) => <article data-part="body" data-html={html} />,
	LinkCard: ({ linkPreview, onOpen }) => (
		<a
			data-part="link-card"
			href={linkPreview.url}
			onClick={onOpen}
			data-title={linkPreview.title ?? ""}
			data-image={linkPreview.imagePath ?? ""}
		>
			{linkPreview.title}
		</a>
	),
	Takes: ({ carlsTake, authorTake }) => (
		<section data-part="takes">
			{carlsTake && <p data-part="carls-take">{`${carlsTake.title}: ${toCarlsTakeText(carlsTake)}`}</p>}
			{carlsTake?.onRegenerate && <button type="button" data-part="regenerate" />}
			{authorTake && <p data-part="author-take">{`${authorTake.title}: ${authorTake.noteText}`}</p>}
		</section>
	),
	Editor: () => <div data-part="editor" />,
}

// what Carl's Take reads: the summary, Carl reading, or the line its author reads if no take came
function toCarlsTakeText(carlsTake: NonNullable<TopicPostTakesProps["carlsTake"]>): string {
	if (carlsTake.summary) {
		return carlsTake.summary
	}
	return carlsTake.isReading ? carlsTake.readingLabel : carlsTake.noTakeLabel
}

// a published link Topic Post as a reader opens it, with a recording, Carl's summary, and a note
const LINK_TOPIC_POST: TopicPostResponse = {
	...TOPIC_POST_DISCUSSION_STORY,
	kind: "link",
	linkUrl: TOPIC_POST_PUBLISHED_LINK_STORY.linkUrl,
	linkPreview: TOPIC_POST_LINK_PREVIEW_STORY,
	html: TOPIC_POST_PUBLISHED_LINK_STORY.html,
	summary: "Carl says the side by side shots matter for anyone choosing a grinder.",
}

// render the page and return its container once the effects run. an MCP view's page shows Carl's Take read only
async function renderPage(topicPost: TopicPostResponse, isTakeReadOnly = false): Promise<HTMLElement> {
	const renderedPage = await renderTestHook(
		() => null,
		() => (
			<TopicPostPage
				topicPost={topicPost}
				isSignedIn
				isEditing={false}
				onPublished={() => {}}
				onEditDone={() => {}}
				onChanged={() => {}}
				isTakeReadOnly={isTakeReadOnly}
				elements={STUB_ELEMENTS}
			>
				<section data-part="comments" />
			</TopicPostPage>
		),
	)
	cleanups.push(renderedPage.close)
	return renderedPage.container
}

// the parts of the page in their order, and the text of one part
function toPageParts(container: HTMLElement): string[] {
	return [...container.querySelectorAll("[data-part]")].map((element) => element.getAttribute("data-part") ?? "")
}
function toPartText(container: HTMLElement, part: string): string | null {
	return container.querySelector(`[data-part="${part}"]`)?.textContent ?? null
}

test("a link Topic Post's page has no header image and dates its details line, then the card, the discussion, and the takes", async () => {
	const container = await renderPage(LINK_TOPIC_POST)
	expect(toPageParts(container)).toEqual([
		"byline",
		"details",
		"link-card",
		"discussion",
		"takes",
		"carls-take",
		"author-take",
		"comments",
	])
	expect(toPartText(container, "byline")).toBe("Posted by")
	expect(toPartText(container, "details")).toMatch(/^\w{3} \d{1,2}, \d{4} · example\.com/)
	expect(toPartText(container, "carls-take")).toBe(
		"Carl's Take: Carl says the side by side shots matter for anyone choosing a grinder.",
	)
	expect(toPartText(container, "author-take")).toBe(
		`${LINK_TOPIC_POST.author.username}'s Take: The side by side shots settled a long argument at our café.`,
	)
})

test("the card keeps its preview", async () => {
	const container = await renderPage(LINK_TOPIC_POST)
	expect(container.querySelector('[data-part="link-card"]')?.getAttribute("data-title")).toBe(
		TOPIC_POST_LINK_PREVIEW_STORY.title ?? "",
	)
})

test("Carl reads a new Topic Post's article until its summary is saved, and a failed preview's card takes the Topic Post's title", async () => {
	const justPublishedAt = new Date().toISOString()
	const container = await renderPage({
		...LINK_TOPIC_POST,
		summary: null,
		linkPreview: toUrlOnlyLinkPreview(LINK_TOPIC_POST.linkUrl ?? ""),
		publishedAt: justPublishedAt,
	})
	expect(toPartText(container, "carls-take")).toBe("Carl's Take: Carl is reading…")
	expect(container.querySelector('[data-part="link-card"]')?.getAttribute("data-title")).toBe(LINK_TOPIC_POST.title)
})

test("a published Topic Post whose link just changed shows Carl reading again", async () => {
	const container = await renderPage({
		...LINK_TOPIC_POST,
		summary: null,
		publishedAt: "2026-01-01T00:00:00.000Z",
		editedAt: new Date().toISOString(),
	})
	expect(toPartText(container, "carls-take")).toBe("Carl's Take: Carl is reading…")
})

test("an older Topic Post whose summary never came shows a reader the author's take alone", async () => {
	const container = await renderPage({ ...LINK_TOPIC_POST, summary: null, publishedAt: "2026-01-01T00:00:00.000Z" })
	expect(toPageParts(container)).toContain("author-take")
	expect(toPageParts(container)).not.toContain("carls-take")
})

// an older link Topic Post of the author's whose take never came
const NO_TAKE_TOPIC_POST: TopicPostResponse = {
	...LINK_TOPIC_POST,
	summary: null,
	publishedAt: "2026-01-01T00:00:00.000Z",
	isAuthor: true,
}

test("its author reads that Carl has no take yet, with Regenerate", async () => {
	const container = await renderPage(NO_TAKE_TOPIC_POST)
	expect(toPartText(container, "carls-take")).toBe("Carl's Take: Carl has no take on this post yet.")
	expect(toPageParts(container)).toContain("regenerate")
})

test("an MCP view shows its author no card for a take that never came", async () => {
	const container = await renderPage(NO_TAKE_TOPIC_POST, true)
	expect(toPageParts(container)).not.toContain("carls-take")
	expect(toPageParts(container)).not.toContain("regenerate")
})

test("an MCP view shows its author's saved take with no Regenerate", async () => {
	const container = await renderPage({ ...LINK_TOPIC_POST, isAuthor: true }, true)
	expect(toPartText(container, "carls-take")).toStartWith("Carl's Take: Carl says")
	expect(toPageParts(container)).not.toContain("regenerate")
})

test("an empty note shows Carl's take alone", async () => {
	const container = await renderPage({ ...LINK_TOPIC_POST, html: "" })
	expect(toPageParts(container)).toContain("carls-take")
	expect(toPageParts(container)).not.toContain("author-take")
})

test("a note's markup reaches the page as text", async () => {
	const container = await renderPage({ ...LINK_TOPIC_POST, html: "<p><i>leaning</i></p>" })
	expect(toPartText(container, "author-take")).toEndWith("'s Take: leaning")
})

test("a written Topic Post keeps Written by and its reading time, with Carl's Take over its own body and no card", async () => {
	const container = await renderPage(TOPIC_POST_DISCUSSION_STORY)
	expect(toPageParts(container)).toEqual([
		"image",
		"byline",
		"details",
		"discussion",
		"takes",
		"carls-take",
		"body",
		"comments",
	])
	expect(container.querySelector('[data-part="byline"]')?.textContent).toBe("Written by")
	expect(container.querySelector('[data-part="details"]')?.textContent).toContain("min read")
	expect(container.querySelector('[data-part="body"]')?.getAttribute("data-html")).toBe(
		TOPIC_POST_DISCUSSION_STORY.html,
	)
})

test("an open of the article from the card sends its Link Click, and a failed send still opens it", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"))
	const container = await renderPage(LINK_TOPIC_POST)

	// the open is a click the browser follows, with a kept-alive send that fails
	const pageWindow = container.ownerDocument.defaultView as unknown as typeof globalThis
	const click = new pageWindow.MouseEvent("click", { bubbles: true, cancelable: true })
	container.querySelector('[data-part="link-card"]')?.dispatchEvent(click)
	expect(click.defaultPrevented).toBe(false)
	await Promise.resolve()
	const linkClickCalls = fetchSpy.mock.calls.filter(([input]) => String(input).endsWith("/link-click"))
	expect(linkClickCalls).toHaveLength(1)
	for (const [input, init] of linkClickCalls) {
		expect(String(input)).toEndWith("/api/topicPosts/post-1/link-click")
		expect(init?.keepalive).toBe(true)
	}
})
