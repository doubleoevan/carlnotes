// one row of a report card, with its score badge and its trend
import type {
	InspectionReportCardElements,
	InspectionScoreBadgeProps,
} from "@carlnotes/core/components/InspectionReportCard"
import { type InspectionScoreTrend, TREND_ARROW_CLASSES } from "@carlnotes/core/lib/inspectionReportCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { ArrowDown, ArrowUp } from "lucide-react"
import type { ComponentProps } from "react"

// each trend's arrow
const TREND_ARROWS = { up: ArrowUp, down: ArrowDown } as const

// each score badge's size: the overall row's, and a subject row's
const INSPECTION_SCORE_BADGE_CLASSES = {
	large: "h-11 min-w-16 text-lg",
	small: "h-8 min-w-14 text-sm",
} as const

/**
 * One row of a report card: the score badge, the name over the trend and the line, and an action at the right.
 */
export function InspectionReportCardRow({
	score,
	scoreColors,
	name,
	trend,
	line,
	action,
	isOverall,
	className,
}: ComponentProps<InspectionReportCardElements["Row"]> & { className?: string }) {
	return (
		<div className={cn("flex flex-row items-center gap-3", isOverall && "pb-2", className)}>
			{score && <InspectionScoreBadge score={score} scoreColors={scoreColors} size={isOverall ? "large" : "small"} />}
			<div className="flex min-w-0 flex-1 flex-col">
				<p className={cn("font-semibold", !score && "text-muted-foreground", isOverall ? "text-base" : "text-sm")}>
					{name}
				</p>
				<p className="text-muted-foreground text-sm">
					{trend && <ScoreTrend trend={trend} />}
					{trend && " · "}
					{line}
				</p>
			</div>
			{action}
		</div>
	)
}

// the row's score badge
function InspectionScoreBadge({ score, size, scoreColors }: InspectionScoreBadgeProps) {
	return (
		<span
			style={scoreColors}
			className={cn(
				"bg-muted inline-flex shrink-0 items-center justify-center rounded-md px-2 font-semibold tabular-nums",
				INSPECTION_SCORE_BADGE_CLASSES[size],
			)}
		>
			{score}
		</span>
	)
}

// the overall row's trend: its green up or red down arrow before its words, kept on one line
function ScoreTrend({ trend: { direction, text } }: { trend: InspectionScoreTrend }) {
	const ArrowIcon = TREND_ARROWS[direction]
	return (
		<span className="whitespace-nowrap">
			<ArrowIcon
				aria-hidden="true"
				className={cn("mr-0.5 inline-block size-3.5 align-[-0.125em]", TREND_ARROW_CLASSES[direction])}
			/>
			{text}
		</span>
	)
}
