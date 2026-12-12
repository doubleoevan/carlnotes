// the link preview card for a linked page or an embedded video, drawn by the shared card with the browser's elements
import {
	type LinkPreviewCardElements,
	type LinkPreviewCardProps,
	LinkPreviewCard as SharedLinkPreviewCard,
} from "@carlnotes/core/components/LinkPreviewCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { AnchorLink } from "./AnchorLink"
import { HostFavicon } from "./HostFavicon"
import { YoutubePlayer } from "./YoutubePlayer"

/**
 * Renders a linked page's preview or a YouTube video that loads on play.
 */
export function LinkPreviewCard(props: LinkPreviewCardProps) {
	return <SharedLinkPreviewCard {...props} elements={LINK_PREVIEW_CARD_ELEMENTS} />
}

// the frame of a linked page's card and of a video's card: a rounded bubble narrower than the message beside it
const LINK_PREVIEW_FRAME_CLASS =
	"border-border bg-bubble/60 mt-1 max-w-[92%] overflow-hidden rounded-xl border @lg:max-w-[75%]"

// the browser's link frame, video frame, image, and text
const LINK_PREVIEW_CARD_ELEMENTS: LinkPreviewCardElements = {
	LinkFrame: ({ url, isUserContent, onOpen, className, children }) => (
		<AnchorLink
			href={url}
			isUserContent={isUserContent}
			onClick={onOpen}
			className={cn(LINK_PREVIEW_FRAME_CLASS, "hover:bg-bubble block", className)}
		>
			{children}
		</AnchorLink>
	),
	VideoFrame: ({ linkPreview, url, isUserContent, onOpen, className, children }) => (
		<div className={cn(LINK_PREVIEW_FRAME_CLASS, className)}>
			<YoutubePlayer
				youtubeVideoId={linkPreview.youtubeVideoId ?? ""}
				title={linkPreview.title}
				thumbnailPath={linkPreview.imagePath}
				isUserContent={isUserContent}
				onPlay={onOpen}
			/>
			<AnchorLink href={url} isUserContent={isUserContent} onClick={onOpen} className="hover:bg-bubble block">
				{children}
			</AnchorLink>
		</div>
	),
	// the page's image, proxied through this origin. it scales whole at its own ratio, and only a very tall image is
	// held to the height limit, cropped from the bottom so the top stays
	PageImage: ({ imagePath }) => (
		<img src={imagePath} alt="" loading="lazy" className="max-h-72 w-full object-cover object-top" />
	),
	Text: ({ host, faviconPath, title, description }) => (
		<div className="px-3 py-2">
			<p className="text-muted-foreground flex items-center gap-1.5 text-xs">
				<HostFavicon faviconPath={faviconPath} />
				{host}
			</p>
			{title && <p className="text-foreground mt-0.5 line-clamp-2 text-sm font-semibold">{title}</p>}
			{description && <p className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">{description}</p>}
		</div>
	),
}
