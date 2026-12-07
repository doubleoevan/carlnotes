// The live list and its loading state share the card, controls and placeholder rows.
// Keep the interactive news rows and their popovers out of the initial route bundle.

import { TOPIC_UPDATES_PAGE_SIZE } from "@carlnotes/contracts/topicUpdates"
import type { TopicUpdatesListElements } from "@carlnotes/core/components/TopicUpdatesList"
import type { TopicUpdatesSkeletonElements } from "@carlnotes/core/components/TopicUpdatesListSkeleton"
import { cn } from "@carlnotes/nightshift/classNames"
import { ChevronRight, Coffee } from "lucide-react"
import { Button } from "@/components/primitives/button"
import { TitleAndDetailsRowsSkeleton } from "@/components/search/TitleAndDetailsRow"
import {
	EXPANDER_CARET_CLASS,
	NEWS_HEADING_ROW_CLASS,
	RESOURCE_LIST_CARD_CLASS,
	SKELETON_SHAPE_CLASS,
} from "@/lib/styleClasses"
export const TOPIC_UPDATES_SKELETON_ELEMENTS: TopicUpdatesSkeletonElements = {
	Block: (props) => <div {...props} />,
	Shape: ({ className }) => <div className={cn(SKELETON_SHAPE_CLASS, className)} />,
}

export const TOPIC_UPDATES_LAYOUT: Pick<
	TopicUpdatesListElements,
	"Card" | "Heading" | "RecapSkeleton" | "WindowPicker" | "WindowOption" | "RowsSkeleton"
> = {
	Card: ({ children }) => <section className={cn(RESOURCE_LIST_CARD_CLASS, "p-5")}>{children}</section>,
	Heading: ({ picker, play, isExpanded, onToggle, children }) => (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the title's button is the keyboard path
		// biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut to that button
		<div
			onClick={onToggle}
			className={cn(NEWS_HEADING_ROW_CLASS, play && "gap-x-2", "cursor-pointer", isExpanded && "mb-4")}
		>
			{/* the title and its cup at the size of a section's title, behind the caret a card section opens and closes
			    with */}
			<div className="flex shrink-0 items-center gap-2">
				<h2 className={cn("font-display text-xl", play && "whitespace-nowrap text-base sm:text-xl")}>
					<button
						type="button"
						aria-expanded={isExpanded}
						onClick={(event) => {
							event.stopPropagation()
							onToggle()
						}}
						className={cn("flex items-center gap-2 text-left", play && "gap-1 sm:gap-2")}
					>
						<ChevronRight className={cn(EXPANDER_CARET_CLASS, isExpanded && "rotate-90")} />
						<Coffee className="size-5 shrink-0" />
						{children}
					</button>
				</h2>
				{play}
			</div>
			{picker}
		</div>
	),
	RecapSkeleton: () => <div aria-hidden="true" className="pending-summary-note news-note-space mb-4" />,
	WindowPicker: ({ label, children }) => (
		// a window's press chooses the window, which opens a closed list, and never closes an open one
		// biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own border and legend, and the group only names its three buttons
		// biome-ignore lint/a11y/useKeyWithClickEvents: the click only stops the heading's press, and the buttons take the keys
		<div
			role="group"
			aria-label={label}
			onClick={(event) => event.stopPropagation()}
			className="flex shrink-0 items-center gap-1"
		>
			{children}
		</div>
	),
	WindowOption: ({ isSelected, onSelect, children }) => (
		<Button variant={isSelected ? "secondary" : "ghost"} size="sm" aria-pressed={isSelected} onClick={onSelect}>
			{children}
		</Button>
	),
	RowsSkeleton: () => (
		<div className="-mx-3">
			<TitleAndDetailsRowsSkeleton rowCount={TOPIC_UPDATES_PAGE_SIZE} />
		</div>
	),
}
