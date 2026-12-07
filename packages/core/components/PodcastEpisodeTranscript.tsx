import type { PodcastEpisodeChapter, PodcastEpisodeTranscriptBlock } from "@carlnotes/contracts/podcast"
import { type ComponentType, type ReactNode, useState } from "react"
import { type PodcastEpisodeChapterLink, toPodcastEpisodeChapterPermalink } from "./PodcastEpisodeChapters"
import {
	type PodcastEpisodeTranscriptTurnElements,
	PodcastEpisodeTranscriptTurns,
} from "./PodcastEpisodeTranscriptTurns"

type Container = ComponentType<{ children: ReactNode; className?: string }>
export type PodcastEpisodeTranscriptElements = PodcastEpisodeTranscriptTurnElements & {
	Card: ComponentType<{ children: ReactNode; isExpanded: boolean }>
	Group: Container
	Heading: Container
	// the control under an actionable chapter's heading, the Fix Prompt button, given the chapter's Inspection Finding.
	// a transcript without it shows no control
	HeadingAction?: ComponentType<{ inspectionFindingId: string }>
	// a finding chapter's link to its code still's lines under its heading. a transcript without it shows no link
	Permalink?: ComponentType<PodcastEpisodeChapterLink>
	Divider: ComponentType
	More: ComponentType<{ isExpanded: boolean; onToggle: () => void; moreLabel: string; lessLabel: string }>
}

/**
 * Composes the expandable transcript with speaker labels and chapter dividers for both apps. A finding chapter's heading
 * has the link to its code still's lines under it, and an actionable chapter's the heading action, if the elements give
 * them.
 */
export function PodcastEpisodeTranscript({
	transcript,
	chapters = [],
	actionableChapterPositions = [],
	elements: { Card, Group, Text, Strong, Heading, HeadingAction, Permalink, Divider, More },
}: {
	transcript: PodcastEpisodeTranscriptBlock[]
	// the podcast episode's chapters, whose finding chapters link their code still's lines
	chapters?: PodcastEpisodeChapter[]
	// the positions of the chapters whose Inspection Finding is open or reopened
	actionableChapterPositions?: number[]
	elements: PodcastEpisodeTranscriptElements
}) {
	// keep transcript expansion independent of playback and navigation
	const [isExpanded, setIsExpanded] = useState(false)
	return (
		<>
			{/* speaker turns and chapter boundaries */}
			<Card isExpanded={isExpanded}>
				{transcript.map((block, index) => {
					// a finding chapter's link, and an actionable chapter's Inspection Finding
					const blockChapter = chapters.find((chapter) => chapter.position === block.chapterPosition)
					const permalink = block.heading && blockChapter ? toPodcastEpisodeChapterPermalink(blockChapter) : null
					const actionFindingId = toHeadingActionFindingId(block, actionableChapterPositions)
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: transcript blocks never reorder
						<Group key={index} className="mb-4 last:mb-0">
							{block.heading ? (
								<Heading className="mb-2 text-center font-bold">{block.heading}</Heading>
							) : index > 0 ? (
								<Divider />
							) : null}
							{Permalink && permalink && <Permalink {...permalink} />}
							{HeadingAction && actionFindingId && <HeadingAction inspectionFindingId={actionFindingId} />}
							<PodcastEpisodeTranscriptTurns turns={block.turns} elements={{ Text, Strong }} />
						</Group>
					)
				})}
			</Card>
			{/* expand the bounded transcript reader */}
			<More
				isExpanded={isExpanded}
				onToggle={() => setIsExpanded(!isExpanded)}
				moreLabel="read more "
				lessLabel="read less "
			/>
		</>
	)
}

// the Inspection Finding of a chapter block whose position is actionable, or null for any other block
function toHeadingActionFindingId(
	{ heading, chapterPosition, inspectionFindingId }: PodcastEpisodeTranscriptBlock,
	actionableChapterPositions: number[],
): string | null {
	const isActionable = chapterPosition !== undefined && actionableChapterPositions.includes(chapterPosition)
	return heading && isActionable && inspectionFindingId ? inspectionFindingId : null
}
