import type { PodcastEpisodeChapter, PodcastEpisodeTranscriptBlock } from "@carlnotes/contracts/podcast"
import {
	type PodcastEpisodeTranscriptElements,
	PodcastEpisodeTranscript as SharedPodcastEpisodeTranscript,
} from "@carlnotes/core/components/PodcastEpisodeTranscript"
import type { FixPromptRequests } from "@carlnotes/core/hooks/useFixPrompt"
import { cn } from "@carlnotes/nightshift/classNames"
import { type ReactNode, useMemo } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { FixPromptButton } from "@/components/inspection/FixPromptButton"
import { MoreButton } from "@/components/topic/MoreButton"
import { useScrollRegionTabStop } from "@/hooks/useScrollRegionTabStop"
import {
	HIGHLIGHT_SCROLLBAR_CLASS,
	INFO_CARD_CLASS,
	SCRIPTED_ONLY_CLASS,
	SCROLL_REGION_FOCUS_CLASS,
} from "@/lib/styleClasses"

/**
 * The web's transcript elements. A Topic Post's discussion card draws its transcript's lines with the same Text and
 * Strong, so a line reads the same in both. The line sets its own size, the info card's, on any card.
 */
export const PODCAST_EPISODE_TRANSCRIPT_ELEMENTS: PodcastEpisodeTranscriptElements = {
	Card: TranscriptCard,
	Group: ({ children, className }) => <div className={className}>{children}</div>,
	Text: ({ children, className }) => <p className={cn("text-sm", className)}>{children}</p>,
	Strong: ({ children, className }) => <span className={className}>{children}</span>,
	Heading: ({ children, className }) => (
		<h3
			className={cn(
				"flex items-center gap-3 before:border-separator-strong before:min-w-6 before:flex-1 before:border-t before:border-dashed after:border-separator-strong after:min-w-6 after:flex-1 after:border-t after:border-dashed",
				className,
			)}
		>
			{children}
		</h3>
	),
	// a finding chapter's file and lines under its heading, which open the code still's lines on GitHub
	Permalink: ({ url, label }) => (
		<p className="mb-3 text-center text-xs">
			<AnchorLink href={url} className="text-muted-foreground hover:text-foreground break-all underline">
				{label}
			</AnchorLink>
		</p>
	),
	Divider: () => <hr className="border-separator-strong mb-3 border-t border-dashed" />,
	More: (props) => <MoreButton {...props} className={SCRIPTED_ONLY_CLASS} />,
}

/**
 * Adapts the shared transcript to server-visible text and a keyboard-scrollable browser card. Given its chapters, each
 * finding chapter's heading has the link to its code still's lines under it. Given the Topic of an inspection podcast
 * episode, each actionable chapter's heading has its Fix Prompt button under it.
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
				<div className="mb-3 flex justify-center">
					<FixPromptButton topicId={topicId} inspectionFindingId={inspectionFindingId} requests={fixPromptRequests} />
				</div>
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

// collapse only after hydration and expose the expanded region to keyboard scrolling
function TranscriptCard({ children, isExpanded }: { children: ReactNode; isExpanded: boolean }) {
	const { ref, tabIndex } = useScrollRegionTabStop<HTMLDivElement>()
	return (
		<div
			ref={ref}
			tabIndex={isExpanded ? tabIndex : undefined}
			className={cn(
				INFO_CARD_CLASS,
				isExpanded
					? ["max-h-160 overflow-y-auto", HIGHLIGHT_SCROLLBAR_CLASS, SCROLL_REGION_FOCUS_CLASS]
					: "scripted:max-h-80 scripted:overflow-hidden scripted:[mask-image:linear-gradient(to_bottom,black_60%,transparent)]",
			)}
		>
			{children}
		</div>
	)
}
