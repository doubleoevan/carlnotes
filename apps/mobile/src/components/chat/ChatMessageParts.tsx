import type { ChatLinkPreview, ChatMessageAttachment } from "@carlnotes/contracts/chat"
import { PODCAST_EPISODE_SPEAKER_NAMES } from "@carlnotes/contracts/podcastEpisodes"
import {
	type CopyMarkdownControlProps,
	CopyMarkdownButton as SharedCopyMarkdownButton,
} from "@carlnotes/core/components/CopyMarkdownButton"
import { isSafeHref } from "@carlnotes/core/lib/safeChatMarkdown"
import { Check, Copy, Paperclip } from "lucide-react-native"
import type { ReactNode } from "react"
import { View } from "react-native"
import { copyText } from "@/clipboard"
import { CoffeeMug } from "@/components/branding/CoffeeMug"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { ThinkingLine } from "@/components/common/ThinkingLine"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { ChatAuthor } from "./ChatAuthor"

/**
 * Shares the existing copy feedback state with the message's native clipboard control.
 */
export function CopyButton({ text }: { text: string }) {
	return <SharedCopyMarkdownButton markdown={text} copyToClipboard={copyText} Control={CopyControl} />
}
function CopyControl({ isCopied, onCopy }: CopyMarkdownControlProps) {
	return (
		<ChatMessageAction accessibilityLabel={isCopied ? "Copied" : "Copy message"} onPress={onCopy}>
			<Icon as={isCopied ? Check : Copy} className="size-3.5 text-muted-foreground" />
		</ChatMessageAction>
	)
}

/**
 * Keep the compact message icons centered within separate touch targets.
 */
export function ChatMessageAction({
	children,
	accessibilityLabel,
	onPress,
}: {
	children: ReactNode
	accessibilityLabel: string
	onPress: () => void
}) {
	return (
		<Button
			variant="ghost"
			hasFullTouchTarget
			className="gap-1 px-2"
			accessibilityLabel={accessibilityLabel}
			onPress={onPress}
		>
			{children}
		</Button>
	)
}

/**
 * Shows stored chat attachment names as chips.
 */
export function ChatMessageAttachmentChips({ attachments }: { attachments: ChatMessageAttachment[] }) {
	return (
		<View className="mt-1 flex-row flex-wrap gap-1">
			{attachments.map((attachment) => (
				<View key={attachment.id} className="flex-row items-center gap-1 rounded bg-muted px-2 py-1">
					<Icon as={Paperclip} className="size-3 text-muted-foreground" />
					<Text className="shrink text-xs text-muted-foreground">{attachment.name}</Text>
				</View>
			))}
		</View>
	)
}

/**
 * Shows the stored web preview metadata below its message, each link's card as the web's chat draws it.
 */
export function ChatLinkPreviews({ previews }: { previews: ChatLinkPreview[] }) {
	return (
		<View className="w-[92%] gap-2">
			{previews
				.filter((preview) => isSafeHref(preview.url))
				.map((preview) => (
					<LinkPreviewCard key={preview.url} linkPreview={preview} className="mt-1" />
				))}
		</View>
	)
}

/**
 * Keeps Carl's author line visible while the first words are on their way.
 */
export function ModelThinkingBubble() {
	return (
		<ChatAuthor authorUserId={null} authorUsername={PODCAST_EPISODE_SPEAKER_NAMES.host}>
			<View className="max-w-[92%] flex-row items-center gap-2 rounded-2xl rounded-bl-sm bg-bubble px-3.5 py-2">
				<CoffeeMug isLoading size={16} className="text-muted-foreground" />
				<ThinkingLine />
			</View>
		</ChatAuthor>
	)
}
