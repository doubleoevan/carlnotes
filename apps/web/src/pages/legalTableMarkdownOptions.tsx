import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { TableCard } from "@/components/table/TableCard"
import { TABLE_CLASS, TABLE_SCROLL_CLASS } from "@/lib/tableClasses"
import { LEGAL_MARKDOWN_OPTIONS } from "./legalMarkdownOptions"

// Keep wide legal tables scrollable inside the card on narrow screens.
function ScrollableTable({ children }: { children?: React.ReactNode }) {
	return (
		<TableCard className="mt-4">
			<div className={TABLE_SCROLL_CLASS}>
				<table className={cn(TABLE_CLASS, "min-w-[34rem] [&_tbody_tr:last-child_td]:border-b-0")}>{children}</table>
			</div>
		</TableCard>
	)
}

// Extend the shared legal typography with bold labels and scrollable tables. A cell's lines are a whole number of pixels
// tall, because a fractional row lets the fixed first column cover the rule above it.
export const LEGAL_TABLE_MARKDOWN_OPTIONS = {
	...LEGAL_MARKDOWN_OPTIONS,
	overrides: {
		...LEGAL_MARKDOWN_OPTIONS.overrides,
		strong: { props: { className: "font-semibold" } },
		table: { component: ScrollableTable },
		th: { props: { className: "border-separator border-b px-3 py-2 align-top font-semibold" } },
		td: { props: { className: "border-separator border-b px-3 py-2 align-top leading-6" } },
	},
} as const
