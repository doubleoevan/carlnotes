// the link preview card for a linked page or an embedded video, drawn by the shared card with native elements
import { toApiUrl } from "@carlnotes/client/apiClient"
import { toPlainText } from "@carlnotes/contracts/spokenText"
import {
	type LinkPreviewCardElements,
	type LinkPreviewCardProps,
	LinkPreviewCard as SharedLinkPreviewCard,
} from "@carlnotes/core/components/LinkPreviewCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { Image } from "expo-image"
import { useState } from "react"
import { Text, View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { HostFavicon } from "@/components/common/HostFavicon"
import { YoutubePlayer } from "@/components/common/YoutubePlayer"
import { toTypeRoleStyle } from "@/typeRoleStyles"

/**
 * Renders a linked page's preview or a YouTube video that loads on play.
 */
export function LinkPreviewCard(props: LinkPreviewCardProps) {
	return <SharedLinkPreviewCard {...props} elements={LINK_PREVIEW_CARD_ELEMENTS} />
}

/**
 * Shows the loading note while a link's card is fetching.
 */
export function LinkPreviewLoading() {
	return <CoffeeLoading isSmall className="py-1" />
}

// the page's image at the preview's ratio, with the loading note until it shows. a missing image leaves the text alone
function LinkPreviewImage({ imagePath }: { imagePath: string }) {
	const [hasImageError, setHasImageError] = useState(false)
	const [isImageLoading, setIsImageLoading] = useState(true)
	if (hasImageError) {
		return null
	}
	return (
		<View>
			<Image
				source={{ uri: toApiUrl(imagePath) }}
				style={{ width: "100%", aspectRatio: 1.91 }}
				contentFit="cover"
				onDisplay={() => setIsImageLoading(false)}
				onError={() => setHasImageError(true)}
				accessible={false}
			/>
			{isImageLoading ? (
				<View className="absolute inset-0 items-center justify-center" pointerEvents="none">
					<LinkPreviewLoading />
				</View>
			) : null}
		</View>
	)
}

// the frame of a linked page's card and of a video's card: a rounded bubble
const LINK_PREVIEW_FRAME_CLASS = "overflow-hidden rounded-xl border border-border bg-bubble/60"

// the native link frame, video frame, image, and text
const LINK_PREVIEW_CARD_ELEMENTS: LinkPreviewCardElements = {
	LinkFrame: ({ url, label, onOpen, className, children }) => (
		<AnchorLink
			href={url}
			accessibilityLabel={label}
			onPress={onOpen}
			className={cn(LINK_PREVIEW_FRAME_CLASS, "active:bg-bubble", className)}
		>
			{children}
		</AnchorLink>
	),
	VideoFrame: ({ linkPreview, url, label, onOpen, className, children }) => (
		<View className={cn(LINK_PREVIEW_FRAME_CLASS, className)}>
			<YoutubePlayer
				key={linkPreview.youtubeVideoId}
				youtubeVideoId={linkPreview.youtubeVideoId ?? ""}
				title={linkPreview.title}
				thumbnailPath={linkPreview.imagePath}
				onPlay={onOpen}
			/>
			<AnchorLink href={url} accessibilityLabel={label} onPress={onOpen}>
				{children}
			</AnchorLink>
		</View>
	),
	PageImage: ({ imagePath }) => <LinkPreviewImage key={imagePath} imagePath={imagePath} />,
	Text: ({ host, faviconPath, title, description }) => (
		<View className="gap-0.5 px-3 py-2">
			<View className="flex-row items-center gap-1.5">
				<HostFavicon faviconPath={faviconPath} />
				<Text style={toTypeRoleStyle("caption")} className="shrink text-muted-foreground" numberOfLines={1}>
					{host}
				</Text>
			</View>
			{title ? (
				<Text style={toTypeRoleStyle("label")} className="text-foreground" numberOfLines={2}>
					{toPlainText(title)}
				</Text>
			) : null}
			{description ? (
				<Text style={toTypeRoleStyle("caption")} className="text-muted-foreground" numberOfLines={2}>
					{toPlainText(description)}
				</Text>
			) : null}
		</View>
	),
}
