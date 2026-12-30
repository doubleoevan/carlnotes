import {
	type NumberedTopicFindingListComponents,
	type NumberedTopicFindingListProps,
	NumberedTopicFindingList as SharedTopicFindingList,
} from "@carlnotes/core/components/NumberedTopicFindingList"
import {
	SafeNoteLink,
	type SafeNoteLinkComponents,
	type SafeNoteLinkProps,
} from "@carlnotes/core/components/SafeNoteLink"
// a scan recap is model-written from pages we don't control, so it renders through a limited Markdown subset

import {
	TopicScanRecap as SharedTopicScanRecap,
	type TopicScanRecapComponents,
	type TopicScanRecapProps,
} from "@carlnotes/core/components/TopicScanRecap"
import { toSafeNoteMarkdown } from "@carlnotes/core/lib/safeNoteMarkdown"
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react"
import { astToJSX } from "markdown-to-jsx/react"
import type * as React from "react"
import { useLayoutEffect, useRef, useState } from "react"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ScrollBox } from "@/components/common/ScrollBox"
import { SourceResultsChart } from "@/components/common/SourceResultsChart"
import { POPOVER_HEADING_CLASS, RECAP_HEADING_CLASS, STANDALONE_LINK_CLASS } from "@/lib/styleClasses"

// clip a long note to this many pixels when collapsed, measured against the rendered output
const COLLAPSED_MAX_HEIGHT = 132

// the destinations a note may actually link to: the kept Findings' stored urls, pages the feed already links to
export type AllowedScanNoteUrls = ReadonlySet<string>

// Use the same link policy for a recap and a published Skill.
function NoteLink(props: SafeNoteLinkProps) {
	return <SafeNoteLink {...props} components={NOTE_LINK_COMPONENTS} />
}

// Keep each guide's source and icon together inside the checked link.
function SkillSourceLink(props: SafeNoteLinkProps) {
	return (
		<NoteLink {...props}>
			<span className="inline-flex items-center gap-1">
				{props.children}
				<ExternalLink aria-hidden="true" className="size-3 shrink-0" />
			</span>
		</NoteLink>
	)
}

// web links retain user-content attributes and sentence styling
const NOTE_LINK_COMPONENTS: SafeNoteLinkComponents = {
	Link: ({ href, children, onPress }) => (
		<AnchorLink href={href} onClick={onPress} isUserContent className="sentence-link">
			{children}
		</AnchorLink>
	),
	Text: ({ children }) => <span>{children}</span>,
}

// a heading at any level renders as one compact display-font line
function NoteHeading({ children }: { children?: React.ReactNode }) {
	return <div className={cn(RECAP_HEADING_CLASS, "mt-2.5 mb-1 first:mt-0")}>{children}</div>
}

// the Markdown subset a note may use
function toSafeNoteOptions(
	allowedUrls: ReadonlySet<string> | undefined,
	variant: "recap" | "article",
	onOpenLink?: () => void,
) {
	return {
		disableParsingRawHTML: true,
		overrides: {
			h1: { component: NoteHeading },
			h2:
				variant === "article"
					? { component: "h4" as const, props: { className: "mt-4 text-base font-bold" } }
					: { component: NoteHeading },
			h3: { component: NoteHeading },
			h4: { component: NoteHeading },
			h5: { component: NoteHeading },
			h6: { component: NoteHeading },
			p: { props: { className: "my-1.5 leading-relaxed first:mt-0 last:mb-0" } },
			ul: { props: { className: "my-1.5 list-disc space-y-1 pl-4" } },
			ol: { props: { className: "my-1.5 list-decimal space-y-1 pl-4" } },
			li: { props: { className: "leading-relaxed" } },
			strong: { props: { className: "text-foreground font-semibold" } },
			hr: { props: { className: "border-separator my-2.5" } },
			a: { component: variant === "article" ? SkillSourceLink : NoteLink, props: { allowedUrls, onOpenLink } },
			img: { component: () => null },
		},
	}
}

/**
 * Render recap and Skill Markdown with links restricted to the supplied sources.
 */
export function SafeNoteText({
	note,
	allowedUrls,
	variant = "recap",
	onOpenLink,
}: {
	note: string
	allowedUrls?: ReadonlySet<string>
	variant?: "recap" | "article"
	onOpenLink?: () => void
}) {
	return astToJSX(toSafeNoteMarkdown(note, allowedUrls), toSafeNoteOptions(allowedUrls, variant, onOpenLink))
}

/**
 * A scan note with findings inside of the scroll box.
 */
export function ScrollNote({
	note,
	allowedUrls,
	copyMarkdown,
	children,
}: {
	note: string
	allowedUrls?: AllowedScanNoteUrls
	copyMarkdown?: string
	children?: React.ReactNode
}) {
	return (
		<ScrollBox copyMarkdown={copyMarkdown}>
			<SafeNoteText note={note} allowedUrls={allowedUrls} />
			{children}
		</ScrollBox>
	)
}

/**
 * The numbered topic finding list: rank, linked title, host, and relevance explanation.
 */
export function NumberedTopicFindingList(props: NumberedTopicFindingListProps) {
	return <SharedTopicFindingList {...props} components={TOPIC_FINDING_LIST_COMPONENTS} />
}

// platform list elements keep the shared Topic Finding composition readable and accessible
const TOPIC_FINDING_LIST_COMPONENTS: NumberedTopicFindingListComponents = {
	List: ({ children }) => <ol className="mt-3 space-y-2.5">{children}</ol>,
	Row: ({ children }) => <li>{children}</li>,
	Link: ({ href, children }) => (
		<AnchorLink href={href} isUserContent className={STANDALONE_LINK_CLASS}>
			{children}
		</AnchorLink>
	),
	Source: ({ children, topicFindingNotePlayback }) => (
		<div data-topic-finding-source className="text-muted-foreground flex items-center gap-1 text-xs">
			{children}
			{topicFindingNotePlayback && <SpeechPlaybackButton {...topicFindingNotePlayback} />}
		</div>
	),
	Explanation: ({ children }) => <p className="mt-0.5">{children}</p>,
}

/**
 * A scan recap popover's body: the full summary with the topic scan's findings numbered below it, the source
 * footnotes chart if the scan has results, then how long the scan took, and its cost.
 */
export function TopicScanRecap(props: TopicScanRecapProps) {
	return (
		<>
			<h2 className={POPOVER_HEADING_CLASS}>Dear Diary</h2>
			<SharedTopicScanRecap {...props} components={SCAN_RECAP_COMPONENTS} />
		</>
	)
}

// DOM-only typography and note renderers surround the shared diary composition
const SCAN_RECAP_COMPONENTS: TopicScanRecapComponents = {
	ScrollBox,
	SafeNoteText,
	TopicFindingList: NumberedTopicFindingList,
	SourceResultsChart,
	Placeholder: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
	Footer: ({ duration, costLabel }) => (
		<div className="text-muted-foreground mt-3 flex items-center justify-between gap-3 text-xs">
			<span>{duration && `${duration} taken`}</span>
			{costLabel !== null && <span>cost: {costLabel}</span>}
		</div>
	),
}

/**
 * A scan recap note, clipped with a Read more / Read less toggle once it grows past the collapsed height.
 * It displays a scrollbar if the note overflows its window height.
 */
export function TopicScanNote({
	note,
	allowedUrls,
	copyMarkdown,
	children,
}: {
	note: string
	allowedUrls?: AllowedScanNoteUrls
	copyMarkdown?: string
	children?: React.ReactNode
}) {
	const contentRef = useRef<HTMLDivElement>(null)
	const [isOverflowing, setIsOverflowing] = useState(false)
	const [isExpanded, setIsExpanded] = useState(false)

	// measure the unclipped content again when fonts, available width or speech controls change
	// biome-ignore lint/correctness/useExhaustiveDependencies: remount the observer after expansion or a change of content
	useLayoutEffect(() => {
		const noteContent = contentRef.current
		if (!noteContent) {
			return
		}
		const measureNote = (): void => {
			const isNoteOverflowing = noteContent.scrollHeight > COLLAPSED_MAX_HEIGHT + 4
			setIsOverflowing(isNoteOverflowing)

			// keep visible links usable and prevent focus from scrolling a clipped result into view
			const collapsedNoteBottom = noteContent.getBoundingClientRect().top + COLLAPSED_MAX_HEIGHT
			for (const control of noteContent.querySelectorAll<HTMLElement>("a, [data-topic-finding-source]")) {
				control.inert = isNoteOverflowing && control.getBoundingClientRect().bottom > collapsedNoteBottom
			}
		}
		measureNote()
		const noteResizeObserver = new ResizeObserver(measureNote)
		noteResizeObserver.observe(noteContent)
		return () => noteResizeObserver.disconnect()
	}, [isExpanded, note, children])

	return (
		<div>
			{isExpanded ? (
				// the expanded note and findings scroll inside a bounded box, so the card keeps its
				// height and Read less stays just below
				<ScrollBox copyMarkdown={copyMarkdown}>
					<SafeNoteText note={note} allowedUrls={allowedUrls} />
					{children}
				</ScrollBox>
			) : (
				<div className="relative">
					{/* the note, clipped to the collapsed height while long and closed */}
					<div
						className={cn(isOverflowing && "overflow-hidden")}
						style={isOverflowing ? { maxHeight: COLLAPSED_MAX_HEIGHT } : undefined}
					>
						<div ref={contentRef}>
							<SafeNoteText note={note} allowedUrls={allowedUrls} />
							{children}
						</div>
					</div>
					{/* a soft fade tells the user the note continues below the clip */}
					{isOverflowing && (
						<div className="from-card pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t to-transparent" />
					)}
				</div>
			)}
			{/* the toggle appears only for a note long enough to clip */}
			{isOverflowing && (
				<button
					type="button"
					onClick={() => setIsExpanded(!isExpanded)}
					className={cn(STANDALONE_LINK_CLASS, "mt-1 text-xs")}
				>
					{isExpanded ? "Read less" : "Read more"}
				</button>
			)}
		</div>
	)
}
