// LinkPreviewCard tests: a chat card's image, host with its favicon chip, title, and description
import { expect, test } from "bun:test"
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import { renderToStaticMarkup } from "react-dom/server"
import { LinkPreviewCard } from "./LinkPreviewCard"

// an article's preview with its image, its favicon, and its description
const ARTICLE_LINK_PREVIEW: ChatLinkPreview = {
	url: "https://www.example.com/a",
	title: "A title",
	description: "A description.",
	imagePath: "/img.png",
	faviconPath: "/fav.png",
	youtubeVideoId: null,
}

// the globe that sits in the favicon's chip while the icon loads
const GLOBE_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-globe text-muted-foreground dark:text-neutral-600 size-3" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"></path><path d="M2 12h20"></path></svg>'

test("a chat card renders its image, host, title, and description", () => {
	const html = renderToStaticMarkup(<LinkPreviewCard linkPreview={ARTICLE_LINK_PREVIEW} />)
	expect(html).toBe(
		[
			'<a href="https://www.example.com/a" target="_blank" rel="noopener noreferrer" class="border-border bg-bubble/60 mt-1 max-w-[92%] overflow-hidden rounded-xl border @lg:max-w-[75%] hover:bg-bubble block">',
			'<img src="/img.png" alt="" loading="lazy" class="max-h-72 w-full object-cover object-top"/>',
			'<div class="px-3 py-2"><p class="text-muted-foreground flex items-center gap-1.5 text-xs">',
			'<span class="border-hero bg-card dark:border-white dark:bg-white relative inline-flex size-[18px] shrink-0 items-center justify-center rounded-full border">',
			`${GLOBE_SVG}<img src="/fav.png" alt="" loading="lazy" class="size-3 invisible absolute"/></span>www.example.com</p>`,
			'<p class="text-foreground mt-0.5 line-clamp-2 text-sm font-semibold">A title</p>',
			'<p class="text-muted-foreground mt-0.5 line-clamp-2 text-xs">A description.</p></div></a>',
		].join(""),
	)
})
