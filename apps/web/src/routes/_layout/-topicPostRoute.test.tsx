// the Topic Post routes as the server renders them: the head, the body's text, the newest Comment, the discussion's
// closed transcript, a link Topic Post's article card and takes, the line for a Topic Post a visitor may not read, the
// redirect to the current slugs, and the 404 a visitor gets for a draft
import { afterAll, beforeAll, expect, test } from "bun:test"
import type { PageHead } from "@carlnotes/contracts/pageHead"
import { EMPTY_REACTION_SUMMARY } from "@carlnotes/contracts/social"
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"
import { TOPIC_POST_LINK_PREVIEW_STORY, TOPIC_POST_LINK_STORY } from "@carlnotes/core/lib/topicPostStories"
import { TOPIC_POST_LABELS } from "@carlnotes/core/lib/topicPosts"
import { RouterProvider } from "@tanstack/react-router"
import { renderToString } from "react-dom/server"
import { VIEWER_COUNT_LINE_CLASS } from "@/lib/styleClasses"
import { loadRouter } from "@/routes/-loadRouter"

// the fixture post's ids and current slugs, and a draft's id, which has no head
const TOPIC_ID = "60221dfa-df65-44fa-84d4-fbaf10d48e5b"
const TOPIC_POST_ID = "9b1c2d3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e"
const DRAFT_ID = "00000000-0000-4000-8000-000000000001"
const TOPIC_POST_PATH = `/topics/${TOPIC_ID}/agents/posts/${TOPIC_POST_ID}/what-agents-shipped`

// a public Topic's link Topic Post, a private Topic's Topic Post, which a visitor may not read, and the app's own link
// Topic Post
const LINK_TOPIC_POST_ID = "9b1c2d3e-4f5a-4b6c-8d7e-0f1a2b3c4d6f"
const LINK_TOPIC_POST_PATH = `/topics/${TOPIC_ID}/agents/posts/${LINK_TOPIC_POST_ID}/flat-burrs`
const PRIVATE_TOPIC_POST_ID = "9b1c2d3e-4f5a-4b6c-8d7e-0f1a2b3c4d70"
const EXPLAINER_TOPIC_POST_ID = "9b1c2d3e-4f5a-4b6c-8d7e-0f1a2b3c4d71"
const PRIVATE_TOPIC_POST_PATH = `/topics/${TOPIC_ID}/agents/posts/${PRIVATE_TOPIC_POST_ID}/kept-private`
const EXPLAINER_TOPIC_POST_PATH = `/topics/${TOPIC_ID}/agents/posts/${EXPLAINER_TOPIC_POST_ID}/flat-burrs`

// the post's page head, as the api returns it
const TOPIC_POST_HEAD = {
	title: "What agents shipped · Agents — CarlNotes",
	cardTitle: "What agents shipped",
	description: "A week of agent releases, sorted by what held up.",
	canonicalUrl: `https://carlnotes.com${TOPIC_POST_PATH}`,
	cardUrl: `https://carlnotes.com${TOPIC_POST_PATH}`,
	imageUrl: `https://carlnotes.com/api/topics/${TOPIC_ID}/preview.png`,
	feedUrl: null,
	isIndexed: true,
	jsonLd: { "@type": "BlogPosting" },
} satisfies PageHead

// the published post, as the api returns it to a visitor, with one Comment on its thread's first page and a
// discussion's recording with its transcript
const TOPIC_POST = {
	id: TOPIC_POST_ID,
	topicId: TOPIC_ID,
	topicName: "Agents",
	title: "What agents shipped",
	author: { userId: "u1", username: "carl", avatarSource: "", avatarVersion: null },
	publishedAt: "2026-11-03T16:00:00.000Z",
	wordCount: 320,
	image: null,
	summary: "A week of agent releases, sorted by what held up.",
	reactionCount: 0,
	path: TOPIC_POST_PATH,
	html: "<html><h1>The short list</h1><p>Three releases held up under real work.</p></html>",
	version: 2,
	editedAt: null,
	isTopicPublic: true,
	reactions: EMPTY_REACTION_SUMMARY,
	commentThread: {
		comments: [
			{
				id: "c1",
				author: { userId: "u2", username: "vienna", avatarSource: "", avatarVersion: null },
				body: "The second one surprised me.",
				mentions: [],
				chapterPosition: null,
				parentCommentId: null,
				isAuthor: false,
				createdAt: "2026-11-03T17:00:00.000Z",
				isEditable: false,
				canDelete: false,
				isSharedWithPodcast: false,
				isAired: false,
				isReported: false,
				reactions: EMPTY_REACTION_SUMMARY,
				replies: [],
				replyCount: 0,
			},
		],
		nextCursor: null,
		weekCommentCount: 1,
		sharedCommentSlots: null,
	},
	isTopicOwner: false,
	isAuthor: false,
	isEditable: false,
	canDelete: false,
	canPublish: false,
	canEditImage: false,
	imageRegenerationQuota: null,
	imageOrigin: null,
	imagePrompt: null,
	discussion: {
		id: "d1",
		durationSeconds: 146,
		publishedAt: "2026-11-03T16:20:00.000Z",
		isRecording: false,
		transcript: [
			{ speakerName: "Carl", text: "Three releases made the short list." },
			{ speakerName: "Vienna", text: "And the second one earned it." },
		],
	},
	discussionRegenerationQuota: null,
	topicImage: null,
} satisfies TopicPostResponse

// the link Topic Post as the api returns it to a visitor, with its head
const LINK_TOPIC_POST = {
	...TOPIC_POST_LINK_STORY,
	id: LINK_TOPIC_POST_ID,
	topicId: TOPIC_ID,
	path: LINK_TOPIC_POST_PATH,
} satisfies TopicPostResponse
const LINK_TOPIC_POST_HEAD = {
	...TOPIC_POST_HEAD,
	canonicalUrl: `https://carlnotes.com${LINK_TOPIC_POST_PATH}`,
	cardUrl: `https://carlnotes.com${LINK_TOPIC_POST_PATH}`,
} satisfies PageHead

// a private Topic's Topic Post head, which keeps the Topic Post out, and no Topic Post for a visitor
const PRIVATE_TOPIC_POST_HEAD = {
	...TOPIC_POST_HEAD,
	canonicalUrl: null,
	cardUrl: `https://carlnotes.com${PRIVATE_TOPIC_POST_PATH}`,
	isIndexed: false,
	jsonLd: null,
} satisfies PageHead

// the explainer Topic Post's head, which leaves the page out of search results and lets a crawler follow its link
const EXPLAINER_TOPIC_POST_HEAD = {
	...LINK_TOPIC_POST_HEAD,
	canonicalUrl: null,
	cardUrl: `https://carlnotes.com${EXPLAINER_TOPIC_POST_PATH}`,
	isIndexed: false,
	areLinksFollowed: true,
	jsonLd: null,
} satisfies PageHead

// the paths the fake fetch was asked for, oldest first
const requestedPaths: string[] = []

// serve the published post's page read, and a 404 for the draft and every other path
const realFetch = globalThis.fetch
beforeAll(() => {
	globalThis.fetch = ((input: RequestInfo | URL) => {
		const { pathname } = new URL(input instanceof Request ? input.url : input.toString())
		requestedPaths.push(pathname)
		if (pathname.endsWith(`${TOPIC_POST_ID}/page`)) {
			return Promise.resolve(Response.json({ head: TOPIC_POST_HEAD, topicPost: TOPIC_POST, userState: null }))
		}
		if (pathname.endsWith(`${LINK_TOPIC_POST_ID}/page`)) {
			return Promise.resolve(Response.json({ head: LINK_TOPIC_POST_HEAD, topicPost: LINK_TOPIC_POST, userState: null }))
		}
		if (pathname.endsWith(`${PRIVATE_TOPIC_POST_ID}/page`)) {
			return Promise.resolve(Response.json({ head: PRIVATE_TOPIC_POST_HEAD, topicPost: null, userState: null }))
		}
		if (pathname.endsWith(`${EXPLAINER_TOPIC_POST_ID}/page`)) {
			const topicPost = { ...LINK_TOPIC_POST, id: EXPLAINER_TOPIC_POST_ID, path: EXPLAINER_TOPIC_POST_PATH }
			return Promise.resolve(Response.json({ head: EXPLAINER_TOPIC_POST_HEAD, topicPost, userState: null }))
		}
		return Promise.resolve(Response.json({ error: "not found" }, { status: 404 }))
	}) as typeof fetch
})
afterAll(() => {
	globalThis.fetch = realFetch
})

// a crawler reads the post's own head, its body's text, and the newest Comment, with no script run
test("a public topic's post renders its head, its body, and its thread on the server", async () => {
	requestedPaths.length = 0
	const { router } = await loadRouter(TOPIC_POST_PATH)
	const html = renderToString(<RouterProvider router={router} />)

	// the server load sends the one page read
	expect(requestedPaths).toEqual([`/api/topic-posts/${TOPIC_POST_ID}/page`])

	// the head is the post's own
	expect(html).toContain("<title>What agents shipped · Agents — CarlNotes</title>")
	expect(html).toContain(`<link rel="canonical" href="https://carlnotes.com${TOPIC_POST_PATH}"`)
	expect(html).toContain('<script type="application/ld+json">{"@type":"BlogPosting"}</script>')

	// the title, the author, the body's text, and the Comment are in the html
	expect(html).toMatch(/<h1[^>]*>[\s\S]*?What agents shipped/)
	expect(html).toContain("carl")
	expect(html).toContain("The short list")
	expect(html).toContain("Three releases held up under real work.")
	expect(html).toContain("The second one surprised me.")
})

// a crawler and a browser without JavaScript read the discussion's transcript, which the card's name opens
test("a post's discussion card renders closed on the server, with its transcript in the html", async () => {
	const { router } = await loadRouter(TOPIC_POST_PATH)
	const html = renderToString(<RouterProvider router={router} />)

	// the card's name is the summary of a details element that is not open
	const [detailsTag = ""] =
		html.match(/<details[^>]*>(?=<summary[^>]*><h2[^>]*>.*?Coffee Break Discussion<\/h2>)/) ?? []
	expect(detailsTag).toStartWith("<details")
	expect(detailsTag).not.toMatch(/\sopen\b/)

	// each turn follows its speaker's name, in a box that is hidden until the details element opens
	const [transcriptBox = ""] = html.match(/<div class="[^"]*group-has-\[details\[open\]\][^"]*">.*?<\/div>/) ?? []
	expect(transcriptBox).toMatch(/^<div class="[^"]*\bhidden\b/)
	expect(transcriptBox).toMatch(/<span[^>]*>Carl: <\/span>Three releases made the short list\./)
	expect(transcriptBox).toMatch(/<span[^>]*>Vienna: <\/span>And the second one earned it\./)
})

// a crawler and a browser without JavaScript read a link Topic Post's article card, Carl's Take, and its author's note
test("a public topic's link Topic Post renders its article card and its takes on the server", async () => {
	const { router } = await loadRouter(LINK_TOPIC_POST_PATH)
	const html = renderToString(<RouterProvider router={router} />)

	// the article card links out as user content, under the Topic Post's own title
	expect(html).toMatch(/<h1[^>]*>[\s\S]*?Why flat burrs suit light roasts/)
	expect(html).toContain(`href="${TOPIC_POST_LINK_PREVIEW_STORY.url}"`)
	expect(html).toContain('rel="noopener ugc"')

	// Carl's Take and the author's note are in the html, and no loading state is
	expect(html).toContain("grinder test that matters for this Topic")
	expect(html).toContain("settled a long argument")
	expect(html).not.toContain("Loading post")
})

// many Topics share one article, so the article's own page is the one that search results show
test("the explainer Topic Post declares noindex, follow and links the article without nofollow", async () => {
	const { router } = await loadRouter(EXPLAINER_TOPIC_POST_PATH)
	const html = renderToString(<RouterProvider router={router} />)
	expect(html).toContain('<meta name="robots" content="noindex, follow"')
	expect(html).not.toContain('rel="canonical"')
	expect(html).not.toContain("application/ld+json")

	// the article's link has no nofollow, and another link Topic Post stays indexed
	const articleLinks = html.match(
		new RegExp(`<a [^>]*href="${RegExp.escape(TOPIC_POST_LINK_PREVIEW_STORY.url)}"[^>]*>`, "g"),
	)
	expect(articleLinks).not.toBeNull()
	expect(articleLinks?.join("")).not.toContain("nofollow")
	const { router: linkTopicPostRouter } = await loadRouter(LINK_TOPIC_POST_PATH)
	expect(renderToString(<RouterProvider router={linkTopicPostRouter} />)).not.toContain('name="robots"')
})

// a visitor who may not read the Topic Post gets its line at once, never a loading state the browser would have to end
test("a private topic's Topic Post renders the missing line on the server, not the loading state", async () => {
	const { router } = await loadRouter(PRIVATE_TOPIC_POST_PATH)
	const html = renderToString(<RouterProvider router={router} />)
	expect(html).toContain(TOPIC_POST_LABELS.missing.replace("'", "&#x27;"))
	expect(html).not.toContain("Loading post")
})

// the id resolves the post, and the url redirects to the current slugs
test("an id-only path and a stale slug redirect permanently to the post's current path", async () => {
	for (const path of [
		`/topics/${TOPIC_ID}/agents/posts/${TOPIC_POST_ID}`,
		`/topics/${TOPIC_ID}/agents/posts/${TOPIC_POST_ID}/an-earlier-title`,
		`/topics/${TOPIC_ID}/old-topic-name/posts/${TOPIC_POST_ID}/what-agents-shipped`,
	]) {
		const { serverLoadResult } = await loadRouter(path)
		if (serverLoadResult?.type !== "redirect") {
			throw new Error(`${path} did not redirect`)
		}

		// the redirect goes to the current path with a permanent status
		const redirectLocation = serverLoadResult.redirect.headers.get("Location") ?? ""
		expect(new URL(redirectLocation, "http://localhost").pathname).toBe(TOPIC_POST_PATH)
		expect(serverLoadResult.redirect.options.statusCode).toBe(301)
	}
})

// a draft has no head, so a request with no session is answered as for a post that does not exist
test("a draft responds 404 to a visitor", async () => {
	const { serverLoadResult } = await loadRouter(`/topics/${TOPIC_ID}/agents/posts/${DRAFT_ID}`)
	expect(serverLoadResult).toMatchObject({ type: "render", status: 404 })
})

// the server render ends a published Topic Post with the empty Visitors line, which fills only after the page mounts
test("a published Topic Post's server render ends with the empty counts line and no viewer count", async () => {
	const { router } = await loadRouter(TOPIC_POST_PATH)
	const html = renderToString(<RouterProvider router={router} />)
	expect(html).toContain(`<p class="${VIEWER_COUNT_LINE_CLASS}"></p>`)
	expect(html).not.toMatch(/\bVisitors\b/)
})
