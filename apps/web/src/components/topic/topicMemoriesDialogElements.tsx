import type { TopicMemoriesDialogElements } from "@carlnotes/core/components/TopicMemoriesDialog"
import { toTabClassName } from "@carlnotes/core/lib/tabClasses"
import { cn } from "@carlnotes/nightshift/classNames"
import { useId } from "react"
import { Pagination } from "@/components/common/Pagination"
import { InspectionFilter } from "@/components/inspection/InspectionFilter"
import { Button } from "@/components/primitives/button"
import { RatingWithFeedback } from "@/components/primitives/rating-with-feedback"
import { TopicMemoriesList, TopicMemoryRow, TopicMemorySkeleton } from "@/components/primitives/topic-memories-list"

/** Supplies the Journal's rating, announcements, and Nightshift list controls. */
export const topicMemoriesDialogElements: TopicMemoriesDialogElements = {
	NoteTabs: ({ labels, selectedIndex, onSelect, children }) => {
		const id = useId()
		return (
			<>
				<div role="tablist" aria-label="Binder checklists" className="flex gap-1 border-b">
					{labels.map((label, index) => (
						<button
							key={label}
							id={`${id}-tab-${index}`}
							type="button"
							role="tab"
							aria-selected={index === selectedIndex}
							aria-controls={`${id}-panel`}
							tabIndex={index === selectedIndex ? 0 : -1}
							className={cn(toTabClassName(index === selectedIndex), "flex-1 justify-center px-1 text-center")}
							onClick={() => onSelect(index)}
							onKeyDown={(event) => {
								// Keep keyboard focus and selection together as the reader moves between tabs.
								const next = {
									ArrowLeft: (index + labels.length - 1) % labels.length,
									ArrowRight: (index + 1) % labels.length,
									Home: 0,
									End: labels.length - 1,
								}
								const target = next[event.key as keyof typeof next]
								if (typeof target === "number") {
									event.preventDefault()
									onSelect(target)
									document.getElementById(`${id}-tab-${target}`)?.focus()
								}
							}}
						>
							{label}
						</button>
					))}
				</div>
				<div
					id={`${id}-panel`}
					role="tabpanel"
					aria-labelledby={`${id}-tab-${selectedIndex}`}
					className="grid min-w-0 items-center gap-4"
				>
					{children}
				</div>
			</>
		)
	},
	NoteFilter: (props) => (
		<div className="flex">
			<InspectionFilter {...props} />
		</div>
	),
	List: TopicMemoriesList,
	Row: TopicMemoryRow,
	Skeleton: TopicMemorySkeleton,
	Rating: RatingWithFeedback,
	Message: ({ children, isError, isRightAligned, isInspecting }) => (
		<p
			className={cn(
				"text-sm",
				isError ? "text-destructive" : "text-muted-foreground",
				isRightAligned && "col-start-2 row-start-1 text-right",
				isInspecting && "shimmer-text w-fit font-semibold text-foreground",
			)}
			role={isError ? "alert" : undefined}
		>
			{children}
		</p>
	),
	Retry: ({ onPress }) => (
		<Button type="button" variant="outline" onClick={onPress}>
			Try again
		</Button>
	),
	Pagination: ({ label, ...props }) => <Pagination {...props} ariaLabel={label} />,
}
