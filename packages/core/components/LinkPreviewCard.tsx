// the link preview card both apps draw: a linked page's image over its host, title, and description, or a YouTube
// player over them, all one link to the page
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import { toUrlHost } from "@carlnotes/contracts/sources"
import type { ComponentType, ReactNode } from "react"

// the preview, the classes that place the card, whether its link is user content, and what opening the page reports
export type LinkPreviewCardProps = {
	linkPreview: ChatLinkPreview
	className?: string
	// a user content link, such as a finding's source, gets rel ugc and keeps its referrer
	isUserContent?: boolean
	onOpen?: () => void
}

// what a frame around the card's text gets: the page's url, the link's accessible name, how it links, and the text
type LinkPreviewFrameProps = Pick<LinkPreviewCardProps, "isUserContent" | "onOpen" | "className"> & {
	url: string
	label: string
	children: ReactNode
}

// each app's card frame that is one link to the page, its frame around a video player with the text under it as the
// link, the page's image, and the host line with the title and the description under it
export type LinkPreviewCardElements = {
	LinkFrame: ComponentType<LinkPreviewFrameProps>
	VideoFrame: ComponentType<LinkPreviewFrameProps & { linkPreview: ChatLinkPreview }>
	PageImage: ComponentType<{ imagePath: string }>
	Text: ComponentType<{ host: string; faviconPath: string | null; title: string | null; description: string | null }>
}

/**
 * Renders a linked page's preview, or a YouTube video's with its player, through each app's elements.
 */
export function LinkPreviewCard({
	linkPreview,
	className,
	isUserContent,
	onOpen,
	elements: { LinkFrame, VideoFrame, PageImage, Text },
}: LinkPreviewCardProps & { elements: LinkPreviewCardElements }) {
	// the host above the page's words, and the link's name
	const host = toUrlHost(linkPreview.url) ?? linkPreview.url
	const frameProps = {
		url: linkPreview.url,
		label: `Open ${linkPreview.title || host}`,
		isUserContent,
		onOpen,
		className,
	}

	// the page's title and description under its host
	const linkPreviewText = (
		<Text
			host={host}
			faviconPath={linkPreview.faviconPath}
			title={linkPreview.title}
			description={linkPreview.description}
		/>
	)

	// a video card holds the player, so only its text is the link
	if (linkPreview.youtubeVideoId) {
		return (
			<VideoFrame {...frameProps} linkPreview={linkPreview}>
				{linkPreviewText}
			</VideoFrame>
		)
	}
	return (
		<LinkFrame {...frameProps}>
			{linkPreview.imagePath && <PageImage imagePath={linkPreview.imagePath} />}
			{linkPreviewText}
		</LinkFrame>
	)
}
