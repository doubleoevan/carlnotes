// the web's report card: the Inspection report button in the top right corner of a graded inspection Topic's issues
// card, which opens the shared report card in a browser dialog, with its rows, its subject links, and Fix all as the
// export's outline button, and the same report card in the Topic's info popover
import {
	type InspectionReportCardElements,
	InspectionReportCardInfo,
	type InspectionReportCardInfoElements,
	type InspectionReportCardProps,
	type ReportCardTopic,
	InspectionReportCardDialog as SharedInspectionReportCardDialog,
} from "@carlnotes/core/components/InspectionReportCard"
import { INSPECTION_REPORT_CARD_COPY } from "@carlnotes/core/lib/inspectionReportCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Button } from "@/components/primitives/button"
import { TopicInfoSection as InfoSection } from "@/components/topic/TopicInfoSection"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { FixPromptExportButton } from "./FixPromptButton"
import { FIX_PROMPT_DIALOG_ELEMENTS } from "./FixPromptDialog"
import { InspectionReportCardRow } from "./InspectionReportCardRow"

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

// the Fix Prompt dialog's frame, each row with Fix all at its right, a subject's open issues as a link-styled button
// that shows them in the issues list, and Fix all as the export's outline button
const INSPECTION_REPORT_CARD_ELEMENTS: InspectionReportCardElements = {
	Frame: FIX_PROMPT_DIALOG_ELEMENTS.Frame,
	InspectionCoverageLine: ({ coverageLabel, coverageReason }) => (
		<div className="min-w-0 wrap-anywhere text-sm">
			{coverageLabel && <p className="font-semibold">{coverageLabel}</p>}
			{coverageReason && <p className="text-muted-foreground">{coverageReason}</p>}
		</div>
	),
	Row: InspectionReportCardRow,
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
