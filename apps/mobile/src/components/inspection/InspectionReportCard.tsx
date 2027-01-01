// the app's report card: the Inspection report button in the top right corner of a graded inspection Topic's issues
// card, which opens the shared report card in a bottom sheet in place of the web's dialog, with its score badges, its
// subject links, and Fix all as the export's outline button, and the same report card in the Topic's info sheet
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
import { ArrowDown, ArrowUp } from "lucide-react-native"
import { type ComponentRef, type RefObject, useMemo, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TopicInfoSection as InfoSection } from "@/components/topic/TopicInfoSection"
import { FixPromptExportButton } from "./FixPromptButton"
import { FIX_PROMPT_DIALOG_ELEMENTS, FixPromptSheet } from "./FixPromptDialog"

// the button the sheet returns focus to
type TriggerRef = RefObject<ComponentRef<typeof View> | null>

// each trend's arrow
const TREND_ARROWS = { up: ArrowUp, down: ArrowDown } as const

// each score badge's size: the overall row's, and a subject row's
const INSPECTION_SCORE_BADGE_CLASSES = {
	large: { badge: "h-11 min-w-16", score: "text-lg" },
	small: { badge: "h-8 min-w-14", score: "text-sm" },
} as const

/**
 * A graded inspection Topic's Inspection report button, highlighted in its issues card's top right corner, which opens
 * the report card the screen read.
 */
export function InspectionReportButton({
	topic,
	...reportCardProps
}: InspectionReportCardProps & { topic: ReportCardTopic }) {
	const [isReportCardOpen, setIsReportCardOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const { openButtonLabel } = INSPECTION_REPORT_CARD_COPY
	return (
		<>
			<Button ref={triggerRef} size="sm" accessibilityLabel={openButtonLabel} onPress={() => setIsReportCardOpen(true)}>
				<Text>{openButtonLabel}</Text>
			</Button>
			{isReportCardOpen && (
				<InspectionReportCardDialog
					topic={topic}
					{...reportCardProps}
					triggerRef={triggerRef}
					onClose={() => setIsReportCardOpen(false)}
				/>
			)}
		</>
	)
}

/**
 * The report card in a bottom sheet, which returns focus to the trigger if given one.
 */
export function InspectionReportCardDialog({
	triggerRef,
	...props
}: InspectionReportCardProps & { topic: ReportCardTopic; triggerRef?: TriggerRef; onClose: () => void }) {
	// the elements with a sheet that returns focus to the trigger, memoized so the sheet stays mounted
	const elements = useMemo<InspectionReportCardElements>(
		() => ({
			...INSPECTION_REPORT_CARD_ELEMENTS,
			// biome-ignore lint/correctness/noComponentHookFactories: memoized on the trigger, so the sheet stays mounted
			Frame: (frameProps) => <FixPromptSheet {...frameProps} triggerRef={triggerRef} />,
		}),
		[triggerRef],
	)
	return <SharedInspectionReportCardDialog {...props} elements={elements} />
}

/**
 * An inspection Topic's report card in its info sheet, under the report card's title, read again after each inspection.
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
		<View
			style={scoreColors && { backgroundColor: scoreColors.backgroundColor }}
			className={cn(
				"shrink-0 items-center justify-center rounded-md bg-muted px-2",
				INSPECTION_SCORE_BADGE_CLASSES[size].badge,
			)}
		>
			<Text
				style={scoreColors && { color: scoreColors.color }}
				className={cn("font-semibold tabular-nums", INSPECTION_SCORE_BADGE_CLASSES[size].score)}
			>
				{score}
			</Text>
		</View>
	)
}

// a row's line in muted text, after the overall row's trend with its green up or red down arrow at the line's start
function RowLine({ trend, line }: { trend?: InspectionScoreTrend | null; line: string }) {
	if (!trend) {
		return <Text className="text-sm text-muted-foreground">{line}</Text>
	}
	return (
		<View className="flex-row items-start gap-0.5">
			<Icon
				as={TREND_ARROWS[trend.direction]}
				className={cn("mt-0.5 size-3.5", TREND_ARROW_CLASSES[trend.direction])}
			/>
			<Text className="shrink text-sm text-muted-foreground">{`${trend.text} · ${line}`}</Text>
		</View>
	)
}

// the Fix Prompt sheet, each row as its score badge beside its name and line, after the overall row's trend, with Fix all
// at its right, a subject's open issues as a link-styled button that shows them in the issues list, and Fix all as the
// export's outline button
const INSPECTION_REPORT_CARD_ELEMENTS: InspectionReportCardElements = {
	Frame: FIX_PROMPT_DIALOG_ELEMENTS.Frame,
	InspectionCoverageLine: ({ coverageLabel, coverageReason }) => (
		<View className="min-w-0">
			{!!coverageLabel && <Text className="text-sm font-semibold">{coverageLabel}</Text>}
			{!!coverageReason && <Text className="text-sm text-muted-foreground">{coverageReason}</Text>}
		</View>
	),
	Row: ({ score, scoreColors, name, trend, line, action, isOverall }) => (
		<View className={cn("flex-row items-center gap-3", isOverall && "pb-2")}>
			{score && <InspectionScoreBadge score={score} scoreColors={scoreColors} size={isOverall ? "large" : "small"} />}
			<View className="min-w-0 flex-1">
				<Text className={cn("font-semibold", !score && "text-muted-foreground", isOverall ? "text-base" : "text-sm")}>
					{name}
				</Text>
				{typeof line === "string" ? <RowLine trend={trend} line={line} /> : line}
			</View>
			{action}
		</View>
	),
	SkillLink: ({ href, children, onOpen }) => (
		<AnchorLink href={href} accessibilityLabel={children} onPress={onOpen}>
			<Text className="shrink text-sm text-link">{children}</Text>
		</AnchorLink>
	),
	Link: ({ label, children, onOpen }) => (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			onPress={onOpen}
			hitSlop={toTouchTargetHitSlop(44)}
			className="active:opacity-75"
		>
			<Text className="text-sm text-link">{children}</Text>
		</Pressable>
	),
	FixAll: FixPromptExportButton,
}

// the sheet's elements: the topic info's labeled section with the rows under its label, and the report card sheet's rows
const INSPECTION_REPORT_CARD_INFO_ELEMENTS: InspectionReportCardInfoElements = {
	...INSPECTION_REPORT_CARD_ELEMENTS,
	Section: ({ label, children }) => (
		<InfoSection label={label}>
			<View className="gap-3 pt-1">{children}</View>
		</InfoSection>
	),
}
