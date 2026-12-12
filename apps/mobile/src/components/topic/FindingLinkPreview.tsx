// a finding's link preview in the Topic Finding sheet: the shared link preview card of the source, as the web's
// finding popover shows it, one link to the source
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import { useFindingLinkPreview } from "@carlnotes/core/hooks/useFindingLinkPreview"
import { View } from "react-native"
import { LinkPreviewCard, LinkPreviewLoading } from "@/components/common/LinkPreviewCard"

// the finding whose preview loads, a supplied preview that keeps stories offline, and what opening the source reports
type FindingLinkPreviewProps = {
	findingId: string
	linkPreview?: ChatLinkPreview | null
	onOpen: () => void
}

/**
 * Renders the finding's link preview, read while the sheet is open unless the caller supplies one.
 */
export function FindingLinkPreview({ findingId, linkPreview: suppliedLinkPreview, onOpen }: FindingLinkPreviewProps) {
	const { linkPreview: fetchedLinkPreview, isLoading } = useFindingLinkPreview(
		findingId,
		suppliedLinkPreview === undefined,
	)
	const linkPreview = suppliedLinkPreview === undefined ? fetchedLinkPreview : suppliedLinkPreview

	// the loading note until the read settles, then the card if the page offers one
	if (isLoading) {
		return (
			<View className="mb-3">
				<LinkPreviewLoading />
			</View>
		)
	}
	if (!linkPreview) {
		return null
	}
	return (
		<View className="mb-3">
			<LinkPreviewCard linkPreview={linkPreview} isUserContent onOpen={onOpen} />
		</View>
	)
}
