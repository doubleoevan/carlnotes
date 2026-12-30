import type { PodcastEpisodeChapter, PodcastEpisodeTranscriptBlock } from "@carlnotes/contracts/podcast"
import {
	type PodcastEpisodeTranscriptElements,
	PodcastEpisodeTranscript as SharedPodcastEpisodeTranscript,
} from "@carlnotes/core/components/PodcastEpisodeTranscript"
import type { FixPromptRequests } from "@carlnotes/core/hooks/useFixPrompt"
import { useMemo } from "react"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ReadingCard } from "@/components/common/ReadingCard"
import { FixPromptButton } from "@/components/inspection/FixPromptButton"
import { Text } from "@/components/primitives/text"

/**
 * The app's transcript elements. A Topic Post's discussion card draws its transcript's lines with the same Text and
 * Strong.
 */
export const PODCAST_EPISODE_TRANSCRIPT_ELEMENTS: PodcastEpisodeTranscriptElements = {
	Card: ReadingCard,
	Group: View,
	Text,
	Strong: Text,
	Heading: ({ children, className }) => (
		<View className="mb-2 flex-row items-center gap-3">
			<View className="min-w-6 flex-1 border-t border-dashed border-separator-strong" />
			<Text accessibilityRole="header" className={`shrink ${className ?? ""}`}>
				{children}
			</Text>
			<View className="min-w-6 flex-1 border-t border-dashed border-separator-strong" />
		</View>
	),
	// a finding chapter's file and lines under its heading, which open the code still's lines on GitHub
	Permalink: ({ url, label }) => (
		<AnchorLink href={url} accessibilityLabel={`Open ${label} on GitHub`} className="mb-3 self-center">
			<Text className="text-center text-xs text-muted-foreground underline">{label}</Text>
		</AnchorLink>
	),
	Divider: () => <View className="mb-3 border-t border-dashed border-separator-strong" />,
}

/**
 * Adapts the shared transcript to bounded platform scrolling with the orange overflow indicator. Given its chapters,
 * each finding chapter's heading has the link to its code still's lines under it. Given the Topic of an inspection
 * podcast episode, each actionable chapter's heading has its Fix Prompt button under it.
 */
export function PodcastEpisodeTranscript({
	transcript,
	chapters,
	topicId,
	canReadFixPrompts,
	actionableChapterPositions,
	fixPromptRequests,
}: {
	transcript: PodcastEpisodeTranscriptBlock[]
	// the podcast episode's chapters, whose finding chapters link their code still's lines under their headings
	chapters?: PodcastEpisodeChapter[]
	// the podcast episode's Topic, and whether the reader passes fixPrompt:read
	topicId?: string
	canReadFixPrompts?: boolean
	actionableChapterPositions?: number[]
	fixPromptRequests?: FixPromptRequests
}) {
	// the elements with the Fix Prompt button under an actionable chapter's heading, if the reader may read fix prompts
	const elements = useMemo<PodcastEpisodeTranscriptElements>(() => {
		if (!topicId || !canReadFixPrompts) {
			return PODCAST_EPISODE_TRANSCRIPT_ELEMENTS
		}
		return {
			...PODCAST_EPISODE_TRANSCRIPT_ELEMENTS,
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the Topic, so the button stays mounted
			HeadingAction: ({ inspectionFindingId }) => (
				<View className="mb-3 items-center">
					<FixPromptButton topicId={topicId} inspectionFindingId={inspectionFindingId} requests={fixPromptRequests} />
				</View>
			),
		}
	}, [topicId, canReadFixPrompts, fixPromptRequests])
	return (
		<SharedPodcastEpisodeTranscript
			transcript={transcript}
			chapters={chapters}
			actionableChapterPositions={actionableChapterPositions}
			elements={elements}
		/>
	)
}
