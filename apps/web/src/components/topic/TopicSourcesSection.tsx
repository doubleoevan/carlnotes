import type { TopicDetails } from "@carlnotes/contracts/topics"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import { toTopicSourceRows } from "@carlnotes/core/lib/topicSources"
import { cn } from "@carlnotes/nightshift/classNames"
import { AudioLines, Diamond, Globe, Link, Plug, Puzzle, Rss } from "lucide-react"
import type * as React from "react"
import { BrandIcon } from "@/components/common/BrandIcon"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import { TopicPersonalSourcesSection } from "./TopicPersonalSourcesSection"

// each source's icon, keyed by the label the line renders. a default source is keyed by its own label instead of its kind
const SOURCE_ICON: Record<string, SourceIcon> = {
	web: Globe,
	url: Link,
	rss: Rss,
	podcast: AudioLines,
	composio: Plug,
	plugin: Puzzle,
	// the four that are somebody's brand use that brand's own logo
	reddit: (props) => <BrandIcon brand="reddit" {...props} />,
	youtube: (props) => <BrandIcon brand="youtube" {...props} />,
	x: (props) => <BrandIcon brand="x" {...props} />,
	bluesky: (props) => <BrandIcon brand="bluesky" {...props} />,
}

// a source's icon is either a lucide icon or one of the brand logos, and both take just a class
type SourceIcon = (props: { className?: string }) => React.ReactNode

// the sources section: a line per default source first, then one line per custom source
export function TopicSourcesSection({
	sources,
	topic,
	personalSources,
	isCard = false,
}: {
	sources: TopicDetails["sources"]
	topic?: TopicDetails
	personalSources?: React.ReactNode
	isCard?: boolean
}) {
	return (
		<>
			<InfoSection label={`Sources · ${sources.length} of ${MAX_TOPIC_SOURCES}`}>
				<div className="space-y-1">
					{toTopicSourceRows(sources).map((source) => (
						<TopicSource key={source.id} {...source} />
					))}
				</div>
			</InfoSection>
			{personalSources ??
				(topic && (
					<TopicPersonalSourcesSection
						topic={topic}
						className={
							isCard
								? "border-b border-dashed border-separator-strong"
								: "border-t border-dashed border-separator-strong"
						}
					/>
				))}
		</>
	)
}

// one line in the sources section
function TopicSource({
	sourceKind,
	summary,
	isMuted,
	screeningMessage,
}: {
	sourceKind: string
	summary: string
	isMuted?: boolean
	screeningMessage?: string | null
}) {
	// a source kind with no icon of its own still gets a neutral marker
	const SourceIcon = SOURCE_ICON[sourceKind] ?? Diamond
	return (
		<div
			className={cn("flex min-w-0 items-baseline gap-1.5", (isMuted || screeningMessage) && "text-muted-foreground")}
		>
			{/* an svg has no baseline of its own, so it aligns by its box bottom and sits high.
			    the nudge drops it down to the text */}
			<SourceIcon aria-hidden="true" className="text-muted-foreground size-3.5 shrink-0 translate-y-0.5" />
			<Tooltip>
				<TooltipTrigger asChild>
					<span className="min-w-0 truncate">
						{sourceKind}
						{summary && <span className="text-muted-foreground"> — {summary}</span>}
						{screeningMessage && <span className="text-muted-foreground"> · {screeningMessage}</span>}
					</span>
				</TooltipTrigger>
				{/* the whole summary, since the row cuts a long url short. hover only, as touch has no hover */}
				{summary && <TooltipContent className="max-w-72 wrap-anywhere">{summary}</TooltipContent>}
			</Tooltip>
		</div>
	)
}
