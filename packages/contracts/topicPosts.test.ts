// Topic Post contract tests: the word count, what a publish needs, a body's plain paragraphs, and a save's title
import { expect, test } from "bun:test"
import { toCodeBlockLanguage } from "./codeBlockLanguages"
import { toTolerantResponseSchema } from "./tolerantReads"
import {
	isLinkTopicPost,
	isTopicPostComplete,
	toBodyParagraphs,
	toLinkFieldUrl,
	toLinkTopicPostUrl,
	topicPostCard,
	topicPostSavePayload,
	toTopicPostNoteHtml,
	toTopicPostNoteText,
	toWordCount,
} from "./topicPosts"

test("words are counted across any whitespace, and an empty text has none", () => {
	expect(toWordCount("one  two\nthree")).toBe(3)
	expect(toWordCount("   ")).toBe(0)
})

test("a publish needs a title and 300 words", () => {
	expect(isTopicPostComplete({ kind: "written", title: "A title", wordCount: 300 })).toBe(true)
	expect(isTopicPostComplete({ kind: "written", title: "A title", wordCount: 299 })).toBe(false)
	expect(isTopicPostComplete({ kind: "written", title: "  ", wordCount: 300 })).toBe(false)
})

test("a link Topic Post publishes with a title, a link, and a note within 500 characters, and needs no words", () => {
	const linkTopicPost = { kind: "link", title: "A title", linkUrl: "https://example.com/a", noteText: "" } as const
	expect(isTopicPostComplete(linkTopicPost)).toBe(true)
	expect(isTopicPostComplete({ ...linkTopicPost, noteText: "a".repeat(500) })).toBe(true)

	// a note past 500 characters, a missing link, and a missing title
	expect(isTopicPostComplete({ ...linkTopicPost, noteText: "a".repeat(501) })).toBe(false)
	expect(isTopicPostComplete({ ...linkTopicPost, linkUrl: null })).toBe(false)
	expect(isTopicPostComplete({ ...linkTopicPost, title: " " })).toBe(false)
})

test("a Topic Post reads as a link Topic Post by its kind alone, and an unknown or absent kind reads as written", () => {
	expect(isLinkTopicPost({ kind: "link" })).toBe(true)
	expect(isLinkTopicPost({ kind: "written" })).toBe(false)
	expect(isLinkTopicPost({ kind: "unknown" })).toBe(false)
	expect(isLinkTopicPost({})).toBe(false)
})

test("the mobile app reads a kind it does not know as the unknown case, which reads as written", () => {
	const unknownKindTopicPostCard = {
		id: "post-1",
		topicId: "topic-1",
		topicName: "Coffee",
		title: "A title",
		kind: "poll",
		author: { userId: "user-1", username: "carl", avatarSource: null, avatarVersion: null },
		publishedAt: null,
		wordCount: 0,
		image: null,
		summary: null,
		reactionCount: 0,
		path: "/p",
	}
	const tolerantCard = toTolerantResponseSchema(topicPostCard).parse(unknownKindTopicPostCard)
	expect(tolerantCard.kind).toBe("unknown")
	expect(isLinkTopicPost(tolerantCard)).toBe(false)
})

test("a link Topic Post names its link, and a written Topic Post or a link Topic Post with no link names none", () => {
	expect(toLinkTopicPostUrl({ kind: "link", linkUrl: "https://a.com" })).toBe("https://a.com")
	expect(toLinkTopicPostUrl({ kind: "link", linkUrl: null })).toBeNull()
	expect(toLinkTopicPostUrl({ kind: "written", linkUrl: null })).toBeNull()
})

test("a save names a link exactly when its kind is link, and a save with no kind names no link", () => {
	const topicPostSave = { title: "A title", html: "<p>Note</p>", version: 1 }
	expect(topicPostSavePayload.parse(topicPostSave).kind).toBeUndefined()
	expect(topicPostSavePayload.safeParse({ ...topicPostSave, linkUrl: "https://a.com" }).success).toBe(false)
	expect(topicPostSavePayload.safeParse({ ...topicPostSave, kind: "written", linkUrl: null }).success).toBe(true)
	expect(topicPostSavePayload.safeParse({ ...topicPostSave, kind: "link", linkUrl: "https://a.com" }).success).toBe(
		true,
	)

	// a link kind without a url, and a written kind with one
	expect(topicPostSavePayload.safeParse({ ...topicPostSave, kind: "link", linkUrl: null }).success).toBe(false)
	expect(topicPostSavePayload.safeParse({ ...topicPostSave, kind: "written", linkUrl: "https://a.com" }).success).toBe(
		false,
	)
})

test("a body's blocks read as plain paragraphs in order, with no empty one", () => {
	const html = "<html><h1>Start</h1><p>First <b>bold</b> line.</p><ul><li>One</li><li>Two</li></ul><p></p></html>"
	expect(toBodyParagraphs(html)).toEqual(["Start", "First bold line.", "One", "Two"])
})

test("a save's title is trimmed, keeps a tab, and is rejected with a control character", () => {
	const parseTitle = (title: string): ReturnType<typeof topicPostSavePayload.safeParse> =>
		topicPostSavePayload.safeParse({ title, html: "", version: 1 })
	expect(parseTitle("  Dialing in ").data?.title).toBe("Dialing in")
	expect(parseTitle("Dialing\tin").success).toBe(true)

	// a NUL, which Postgres text cannot hold, and an escape character
	expect(parseTitle("Dialing\u0000in").success).toBe(false)
	expect(parseTitle("Dialing\u001bin").success).toBe(false)
})

test("a language, an extension, or a fence's short name reads as its code block language, in any case", () => {
	// the language itself, an extension, and a short name in capitals
	expect(toCodeBlockLanguage("rust")).toBe("rust")
	expect(toCodeBlockLanguage("tsx")).toBe("typescript")
	expect(toCodeBlockLanguage("YML")).toBe("yaml")

	// a name off the list, and an object's own key, read as none
	expect(toCodeBlockLanguage("toml")).toBeNull()
	expect(toCodeBlockLanguage("constructor")).toBeNull()
})

test("a link Topic Post's note is stored as one escaped paragraph a line and reads back as its lines", () => {
	const noteHtml = toTopicPostNoteHtml("First <line>\n\n  Second & last  ")
	expect(noteHtml).toBe("<p>First &lt;line&gt;</p><p>Second &amp; last</p>")
	expect(toTopicPostNoteText(noteHtml)).toBe("First <line>\nSecond & last")
	expect(toTopicPostNoteHtml("   ")).toBe("")
})

// a pasted or typed http or https url reads as a link, and a partial url or another scheme does not
test("toLinkFieldUrl reads only an http or https url", () => {
	expect(toLinkFieldUrl(" https://example.com/essay ")).toBe("https://example.com/essay")
	expect(toLinkFieldUrl("http://127.0.0.1/admin")).toBe("http://127.0.0.1/admin")
	expect(toLinkFieldUrl("HTTPS://example.org")).toBe("HTTPS://example.org")

	// a partial url, another scheme, and an empty field read as no link
	expect(toLinkFieldUrl("example")).toBeNull()
	expect(toLinkFieldUrl("https://")).toBeNull()
	expect(toLinkFieldUrl("mailto:carl@example.com")).toBeNull()
	expect(toLinkFieldUrl("https:example.org")).toBeNull()
	expect(toLinkFieldUrl("")).toBeNull()
})
