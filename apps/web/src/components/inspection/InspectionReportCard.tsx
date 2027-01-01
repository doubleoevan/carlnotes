// the web's report card: the Inspection report button in the top right corner of a graded inspection Topic's issues
// card, which opens the shared report card in a browser dialog, with its score badges, its subject links, and Fix all as
// the export's outline button, and the same report card in the Topic's info popover
import {
	type InspectionReportCardElements,
	InspectionReportCardInfo,
	type InspectionReportCardInfoElements,
	type InspectionReportCardProps,
	type InspectionScoreBadgeProps,
	type ReportCardTopic,
	InspectionReportCardDialog as SharedInspectionReportCardDialog,
} from "@carlnotes/core/components/InspectionReportCard"
import {
	INSPECTION_REPORT_CARD_COPY,
	type InspectionScoreTrend,
	TREND_ARROW_CLASSES,
} from "@carlnotes/core/lib/inspectionReportCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { ArrowDown, ArrowUp } from "lucide-react"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Button } from "@/components/primitives/button"
import { TopicInfoSection as InfoSection } from "@/components/topic/TopicInfoSection"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { FixPromptExportButton } from "./FixPromptButton"
import { FIX_PROMPT_DIALOG_ELEMENTS } from "./FixPromptDialog"

// each trend's arrow
const TREND_ARROWS = { up: ArrowUp, down: ArrowDown } as const

// each score badge's size: the overall row's, and a subject row's
const INSPECTION_SCORE_BADGE_CLASSES = {
	large: "h-11 min-w-16 text-lg",
	small: "h-8 min-w-14 text-sm",
} as const

/**
 * A graded inspection Topic's Inspection report button, highlighted in its issues card's top right corner, which opens
 * the report card the page read.
 */
export function InspectionReportButton({
	topic,
	...reportCardProps
}: InspectionReportCardProps & { topic: ReportCardTopic }) {
	const [isReportCardOpen, setIsReportCardOpen] = useState(false)
	return (
		<>
			<Button size="sm" onClick={() => setIsReportCardOpen(true)}>
				{INSPECTION_REPORT_CARD_COPY.openButtonLabel}
			</Button>
			{isReportCardOpen && (
				<InspectionReportCardDialog topic={topic} {...reportCardProps} onClose={() => setIsReportCardOpen(false)} />
			)}
		</>
	)
}

/**
 * The report card in a browser dialog.
 */
export function InspectionReportCardDialog(
	props: InspectionReportCardProps & { topic: ReportCardTopic; onClose: () => void },
) {
	return <SharedInspectionReportCardDialog {...props} elements={INSPECTION_REPORT_CARD_ELEMENTS} />
}

/**
 * An inspection Topic's report card in its info popover, under the report card's title, read again after each
 * inspection.
 */
export function InspectionReportCardInfoSection({ topic }: { topic: ReportCardTopic & { lastScanAt: string | null } }) {
	return (
		<InspectionReportCardInfo
			topic={topic}
			reloadKey={topic.lastScanAt ?? ""}
			elements={INSPECTION_REPORT_CARD_INFO_ELEMENTS}
		/>
	)
}

// the row’s score badge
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

// the Fix Prompt dialog's frame, each row as its score badge beside its name and line, after the overall row's trend,
// with Fix all at its right, a subject's open issues as a link-styled button that shows them in the issues list, and
// Fix all as the export's outline button
const INSPECTION_REPORT_CARD_ELEMENTS: InspectionReportCardElements = {
	Frame: FIX_PROMPT_DIALOG_ELEMENTS.Frame,
	InspectionCoverageLine: ({ coverageLabel, coverageReason }) => (
		<div className="min-w-0 wrap-anywhere text-sm">
			{coverageLabel && <p className="font-semibold">{coverageLabel}</p>}
			{coverageReason && <p className="text-muted-foreground">{coverageReason}</p>}
		</div>
	),
	Row: ({ score, scoreColors, name, trend, line, action, isOverall }) => (
		<div className={cn("flex flex-row items-center gap-3", isOverall && "pb-2")}>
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
	),
	SkillLink: ({ href, children, onOpen }) => (
		<AnchorLink href={href} onClick={onOpen} className={cn(STANDALONE_LINK_CLASS, "text-left wrap-anywhere")}>
			{children}
		</AnchorLink>
	),
	Link: ({ label, children, onOpen }) => (
		<button
			type="button"
			aria-label={label}
			onClick={onOpen}
			className={cn(STANDALONE_LINK_CLASS, "cursor-pointer text-left")}
		>
			{children}
		</button>
	),
	FixAll: FixPromptExportButton,
}

// the popover's elements: the topic info's labeled section with the rows under its label, and the dialog's rows
const INSPECTION_REPORT_CARD_INFO_ELEMENTS: InspectionReportCardInfoElements = {
	...INSPECTION_REPORT_CARD_ELEMENTS,
	Section: ({ label, children }) => (
		<InfoSection label={label}>
			<div className="flex flex-col gap-3 pt-1">{children}</div>
		</InfoSection>
	),
}
