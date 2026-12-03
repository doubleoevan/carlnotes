// a bordered box that scrolls its overflow, with a tab stop, the highlight scrollbar, and an optional copy button

import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { useEffect } from "react"
import { useScrollRegionTabStop } from "@/hooks/useScrollRegionTabStop"
import { HIGHLIGHT_SCROLLBAR_CLASS, SCROLL_REGION_FOCUS_CLASS } from "@/lib/styleClasses"
import { CopyMarkdownButton } from "./CopyMarkdownButton"

/**
 * A bordered box that scrolls when its content overflows, with a thin visible scrollbar to indicate that it is
 * scrollable. With copyMarkdown set, a copy button stays on the corner instead of scrolling away, offering the box's
 * content as Markdown for an AI. With scrollToTopOn set, a change of that value scrolls the box back to its top.
 */
export function ScrollBox({
	children,
	copyMarkdown,
	scrollToTopOn,
	shouldShowBorderOnOverflow = false,
	className,
	boxClassName,
}: {
	children: React.ReactNode
	copyMarkdown?: string
	scrollToTopOn?: unknown
	shouldShowBorderOnOverflow?: boolean
	// the scrolling element's own classes, for a caller that bounds its height
	className?: string
	// the bordered box's classes, for a caller that lets the box shrink
	boxClassName?: string
}) {
	// the scrolling element and its tab stop
	const { ref: scrollBoxRef, tabIndex } = useScrollRegionTabStop<HTMLDivElement>()

	// a change of scrollToTopOn scrolls the box back to its top
	// biome-ignore lint/correctness/useExhaustiveDependencies: the value is the trigger, read through the ref
	useEffect(() => {
		scrollBoxRef.current?.scrollTo({ top: 0 })
	}, [scrollToTopOn])
	return (
		<div
			className={cn(
				"group relative rounded-md",
				shouldShowBorderOnOverflow ? "-mx-2" : "border border-primary/50",
				boxClassName,
			)}
		>
			{/* draw the frame outside the measured text so it cannot create its own overflow */}
			{shouldShowBorderOnOverflow && tabIndex === 0 && (
				<div
					aria-hidden="true"
					className="pointer-events-none absolute inset-x-0 -inset-y-1 rounded-md border border-primary/50"
				/>
			)}
			<div
				ref={scrollBoxRef}
				tabIndex={tabIndex}
				className={cn(
					"overflow-y-auto",
					shouldShowBorderOnOverflow ? "px-2" : "max-h-72 p-2",
					HIGHLIGHT_SCROLLBAR_CLASS,
					SCROLL_REGION_FOCUS_CLASS,
					className,
				)}
			>
				{children}
			</div>
			{copyMarkdown && <CopyMarkdownButton markdown={copyMarkdown} />}
		</div>
	)
}
