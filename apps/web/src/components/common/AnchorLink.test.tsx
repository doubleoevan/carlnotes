// render tests for AnchorLink, which renders each kind of href its own way
import { expect, mock, test } from "bun:test"
import { act } from "react"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { renderTestHook } from "@/lib/hookTestHarness"
import { AnchorLink, LinkBaseUrlContext, LinkOpenerContext, LinkRefContext } from "./AnchorLink"

// a scheme link and a server path are plain anchors with no target and no rel, and an api file keeps its download
test("a scheme link and a server path render plain anchors", async () => {
	const anchorsHtml = await renderWithRouter(
		<>
			<AnchorLink href="mailto:carl@carlnotes.com">Email</AnchorLink>
			<AnchorLink href="/docs/start">Docs</AnchorLink>
			<AnchorLink href="/nightshift/">Nightshift</AnchorLink>
			<AnchorLink href="/api/attachments/a1/download" download="notes.txt">
				notes.txt
			</AnchorLink>
		</>,
	)
	expect(anchorsHtml).toContain('<a href="mailto:carl@carlnotes.com">Email</a>')
	expect(anchorsHtml).toContain('<a href="/docs/start">Docs</a>')
	expect(anchorsHtml).toContain('<a href="/nightshift/">Nightshift</a>')
	expect(anchorsHtml).toContain('<a href="/api/attachments/a1/download" download="notes.txt">notes.txt</a>')
})

// an internal link keeps its query and hash, and a number in the query stays unquoted
test("an internal link keeps its query and hash", async () => {
	const linksHtml = await renderWithRouter(
		<>
			<AnchorLink href="/signup?cta=header#plans">Sign up</AnchorLink>
			<AnchorLink href="/?featured=2">Featured</AnchorLink>
		</>,
	)
	expect(linksHtml).toContain('href="/signup?cta=header#plans"')
	expect(linksHtml).toContain('href="/?featured=2"')
})

// an external link opens a new tab, a user content link gets rel ugc and keeps its referrer, a protocol-relative url is
// external too, and a javascript scheme renders with no href
test("an external link opens a new tab with its rel", async () => {
	const linksHtml = await renderWithRouter(
		<>
			<AnchorLink href="https://example.com/docs">Docs</AnchorLink>
			<AnchorLink href="https://example.com/finding" isUserContent>
				Finding
			</AnchorLink>
			<AnchorLink href="//example.com/other">Other</AnchorLink>
			{/* biome-ignore lint/security/noScriptUrl: the test proves this scheme renders with no href */}
			<AnchorLink href="javascript:alert(1)">Script</AnchorLink>
		</>,
	)
	expect(linksHtml).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Docs</a>')
	expect(linksHtml).toContain('<a href="https://example.com/finding" target="_blank" rel="noopener ugc">Finding</a>')
	expect(linksHtml).toContain('<a href="//example.com/other" target="_blank" rel="noopener noreferrer">Other</a>')
	expect(linksHtml).toContain('<a target="_blank" rel="noopener noreferrer">Script</a>')
	expect(linksHtml).not.toContain("javascript:")
})

// isNewTab gives a server path and an internal route the same target and rel as an external link
test("isNewTab opens a server path and an internal route in a new tab", async () => {
	const linksHtml = await renderWithRouter(
		<>
			<AnchorLink href="/docs" isNewTab>
				Docs
			</AnchorLink>
			<AnchorLink href="/profiles/u1" isNewTab>
				Profile
			</AnchorLink>
		</>,
	)
	expect(linksHtml).toContain('<a href="/docs" target="_blank" rel="noopener noreferrer">Docs</a>')
	expect(linksHtml).toMatch(/<a [^>]*href="\/profiles\/u1"[^>]*>Profile<\/a>/)
	expect(linksHtml).toMatch(/<a [^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>Profile<\/a>/)
})

test("host links resolve against the connected site when the sandbox rejects a document base", async () => {
	const openLink = mock<(url: string) => void>(() => {})
	const hook = await renderTestHook(
		() => null,
		() => (
			<LinkBaseUrlContext.Provider value="http://localhost:5173/">
				<LinkOpenerContext.Provider value={openLink}>
					<AnchorLink href="/topics/terrarium" isNewTab>
						Topic
					</AnchorLink>
					<AnchorLink href="https://en.wikipedia.org/wiki/Terrarium">Article</AnchorLink>
				</LinkOpenerContext.Provider>
			</LinkBaseUrlContext.Provider>
		),
	)
	try {
		// the test document has no usable web base, matching an opaque host frame
		expect(document.baseURI).toBe("about:blank")
		const links = [...hook.container.querySelectorAll<HTMLAnchorElement>("a")]
		await act(async () => {
			links[0]?.click()
			links[1]?.click()
		})
		expect(openLink.mock.calls).toEqual([
			["http://localhost:5173/topics/terrarium"],
			["https://en.wikipedia.org/wiki/Terrarium"],
		])

		// each link opens a new tab on its own too, so a click before the page hydrates never loads it in the frame
		expect(links.map((link) => link.target)).toEqual(["_blank", "_blank"])
	} finally {
		await hook.close()
	}
})

// only an existing local Codex chat may use its native scheme
test("Codex chat links open the app while action links remain inert", async () => {
	const reference = "codex://threads/00000000-0000-4000-8000-000000000001"
	const html = await renderWithRouter(
		<>
			<AnchorLink href={reference}>Conversation</AnchorLink>
			<AnchorLink href="codex://threads/new?prompt=run">New</AnchorLink>
			<AnchorLink href="codex://settings">Settings</AnchorLink>
		</>,
	)
	expect(html).toContain(`<a href="${reference}">Conversation</a>`)
	expect(html).not.toContain('href="codex://threads/new')
	expect(html).not.toContain('href="codex://settings')
})

// under a ref, a link on the site's own origin includes it in its href and its opened url, before the fragment, and a
// link to another origin and a link with no ref stay as they are
test("a link under a ref includes it on the site's origin alone", async () => {
	const openLink = mock((_url: string) => {})
	const hook = await renderTestHook(
		() => null,
		() => (
			<LinkBaseUrlContext.Provider value="https://carlnotes.com">
				<LinkOpenerContext.Provider value={openLink}>
					<LinkRefContext.Provider value="topic-widget">
						<AnchorLink href="/topics/topic-1/coffee/episodes/1#film">Watch</AnchorLink>
						<AnchorLink href="https://example.com/article">Article</AnchorLink>
					</LinkRefContext.Provider>
					<AnchorLink href="/topics/topic-1/coffee">Topic</AnchorLink>
				</LinkOpenerContext.Provider>
			</LinkBaseUrlContext.Provider>
		),
	)
	try {
		// each href, which a middle click or a copied address reads
		const links = [...hook.container.querySelectorAll<HTMLAnchorElement>("a")]
		expect(links.map((link) => link.getAttribute("href"))).toEqual([
			"https://carlnotes.com/topics/topic-1/coffee/episodes/1?ref=topic-widget#film",
			"https://example.com/article",
			"https://carlnotes.com/topics/topic-1/coffee",
		])

		// the urls a click opens
		await act(async () => {
			for (const link of links) {
				link.click()
			}
		})
		expect(openLink.mock.calls).toEqual([
			["https://carlnotes.com/topics/topic-1/coffee/episodes/1?ref=topic-widget#film"],
			["https://example.com/article"],
			["https://carlnotes.com/topics/topic-1/coffee"],
		])
	} finally {
		await hook.close()
	}
})
