// the web's elements for the shared Dashboard: the Activity page's accordion of sections with every one open,
// table cards around the charts, and the small select and the radio buttons at each card's top right

import { DASHBOARD_TOP_ITEM_COUNT } from "@carlnotes/contracts/dashboards"
import type { DashboardElements } from "@carlnotes/core/components/Dashboard"
import type { RadioGroupElements } from "@carlnotes/core/components/RadioGroup"
import type { TeamDropdownElements } from "@carlnotes/core/components/TeamDropdown"
import { toDashboardBarChartHeight, toDashboardChartSkeleton } from "@carlnotes/core/lib/dashboardChartSkeleton"
import {
	DASHBOARD_CHART_HEIGHTS,
	type DashboardChartName,
	type DashboardChartRenderers,
	dashboardChartNames,
} from "@carlnotes/core/lib/dashboardCharts"
import { DASHBOARD_MAP_BOX } from "@carlnotes/core/lib/dashboardMapPins"
import { cn } from "@carlnotes/nightshift/classNames"
import { Coffee } from "lucide-react"
import { createContext, type ReactNode, use, useId } from "react"
import { TeamAvatar } from "@/components/branding/TeamAvatar"
import { AccordionSection } from "@/components/common/AccordionSection"
import { WordByWordText } from "@/components/common/WordByWordText"
import { Accordion } from "@/components/primitives/accordion"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { TableCard } from "@/components/table/TableCard"
import {
	HIGHLIGHTED_SELECT_CLASS,
	PLAIN_PAGE_BUTTON_CLASS,
	SECTIONS_UNDER_AVATAR_HEADER_CLASS,
} from "@/lib/styleClasses"

/**
 * Returns the web's Dashboard elements with a chart renderer set.
 */
export function toWebDashboardElements(chartRenderers: DashboardChartRenderers): DashboardElements {
	return { ...WEB_DASHBOARD_ELEMENTS, ...chartRenderers }
}

// the web's elements around the charts
const WEB_DASHBOARD_ELEMENTS: Omit<DashboardElements, keyof DashboardChartRenderers> = {
	// the accordion with every section open, and the pie beside the word cloud from 48rem
	Rows: ({ children }) => (
		<Accordion type="multiple" defaultValue={[...dashboardChartNames]} className={SECTIONS_UNDER_AVATAR_HEADER_CLASS}>
			{children}
		</Accordion>
	),
	// the pair's last section is never the page's last, so it keeps its divider while closed as the first one does
	PairRow: ({ children }) => (
		<div className="grid grid-cols-1 gap-x-6 *:min-w-0 md:grid-cols-2 [&>[data-state=closed]:last-child]:border-b">
			{children}
		</div>
	),
	Section: ({ value, title, titleEmoji, children }) => (
		<AccordionSection
			value={value}
			title={
				titleEmoji ? (
					<>
						{title} <span aria-hidden="true">{titleEmoji}</span>
					</>
				) : (
					title
				)
			}
			isContentKept
		>
			{children}
		</AccordionSection>
	),

	// the chart's card, its empty card with its line in the middle at the chart's height, and its loading card, each with
	// the chart's controls at its top right, Carl's AI summary under them if the card has it, and its body a gap below
	Card: ({ controls, aiSummary, children }) => (
		<TableCard className="mb-2">
			<CardControls>{controls}</CardControls>
			{aiSummary}
			<div className="mt-3">{children}</div>
		</TableCard>
	),
	EmptyCard: ({ controls, aiSummary, height, children }) => (
		<TableCard className="mb-2">
			<CardControls>{controls}</CardControls>
			{aiSummary}
			<p className="text-muted-foreground mt-3 flex items-center justify-center text-lg" style={{ height }}>
				{children}
			</p>
		</TableCard>
	),
	LoadingCard: ({ chartName, isSingleDay, controls, aiSummary }) => (
		<TableCard className="mb-2">
			<CardControls>{controls}</CardControls>
			{aiSummary}
			<div className="mt-3">
				<ChartPlaceholder chartName={chartName} isSingleDay={isSingleDay} />
			</div>
		</TableCard>
	),

	// Carl's AI summary in the bar chart's card in the display font, as if in his hand, and its placeholder of three lines hidden from assistive technology
	UpdatesTitle: ({ children }) => (
		<h3 className="flex min-w-0 flex-1 items-center gap-1 font-display text-base sm:gap-2 sm:text-xl">
			<Coffee aria-hidden="true" className="size-5 shrink-0" />
			{children}
		</h3>
	),
	AiSummary: ({ children }) => (
		<div className="mt-3">
			<WordByWordText>{children}</WordByWordText>
		</div>
	),
	AiSummaryShape: () => <div aria-hidden="true" className="pending-summary-note dashboard-note-space mt-3" />,

	// the small select at a card's top right, named for assistive tech, and the team dropdown highlighted in the primary
	// color. a choice's icon shows in the list, and the button shows the chosen label alone
	Select: ({ label, value, choices, onChange, triggerVariant }) => (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger
				size={triggerVariant === "plain" ? "default" : "sm"}
				aria-label={label}
				className={cn(
					triggerVariant === "plain" && [PLAIN_PAGE_BUTTON_CLASS, "border-border hover:bg-card"],
					triggerVariant === "highlighted" && HIGHLIGHTED_SELECT_CLASS,
				)}
			>
				<SelectValue>{choices.find((choice) => choice.value === value)?.label}</SelectValue>
			</SelectTrigger>
			<SelectContent>
				{choices.map((choice) => (
					<SelectItem key={choice.value} value={choice.value}>
						{choice.icon}
						{choice.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	),

	// a podcast chart's Podcast episodes, Films, and Both as one row of radio buttons, the chosen one highlighted
	RadioGroup: { Group: RadioButtonGroup, Option: RadioButton },
}

// the web's radio group elements: the Dashboard's row of radio buttons, which other pages' filters show too
export const WEB_RADIO_GROUP_ELEMENTS: RadioGroupElements = WEB_DASHBOARD_ELEMENTS.RadioGroup

// the web's small select at a card's top right: the Dashboard's, which other cards' filters show too
export const WEB_CARD_SELECT: DashboardElements["Select"] = WEB_DASHBOARD_ELEMENTS.Select

/**
 * A card's top row: its line, if any, at the left and its select, or a row of controls, at the right, which wraps under
 * the line on a narrow screen and keeps to the right.
 */
export function CardTopRow({ line, select }: { line?: ReactNode; select: ReactNode }) {
	return (
		<div className="flex flex-wrap items-center gap-2">
			{line}
			<div className="ml-auto flex items-center gap-2">{select}</div>
		</div>
	)
}

// the web's team dropdown elements: the Dashboard's select, and the team's avatar at the size of the select's text
export const WEB_TEAM_DROPDOWN_ELEMENTS: TeamDropdownElements = {
	Select: WEB_DASHBOARD_ELEMENTS.Select,
	TeamAvatar: ({ team }) => <TeamAvatar team={team} className="size-5" />,
}

// the widths of the AI summary placeholder's lines, the last one short like an AI summary's end

// a card's controls, at its top right
function CardControls({ children }: { children: ReactNode }) {
	return <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
}

// the radio group's name, which its options share so the arrow keys move between them
const RadioGroupNameContext = createContext("")

// the row of radio buttons, named for assistive tech by its hidden legend
function RadioButtonGroup({ label, children }: { label: string; children: ReactNode }) {
	return (
		<fieldset className="bg-card flex rounded-md border p-0.5 shadow-xs">
			<legend className="sr-only">{label}</legend>
			<RadioGroupNameContext value={useId()}>{children}</RadioGroupNameContext>
		</fieldset>
	)
}

// one radio button: the native input, hidden, under its highlighted label
function RadioButton({ label, isSelected, onSelect }: { label: string; isSelected: boolean; onSelect: () => void }) {
	return (
		<label className="cursor-pointer">
			<input
				type="radio"
				name={use(RadioGroupNameContext)}
				checked={isSelected}
				onChange={onSelect}
				className="peer sr-only"
			/>
			<span
				className={cn(
					"peer-focus-visible:ring-ring/50 block rounded px-2 py-1 text-xs font-medium peer-focus-visible:ring-2",
					isSelected ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
				)}
			>
				{label}
			</span>
		</label>
	)
}

/**
 * Shows a chart's placeholder while its code or its selection loads.
 */
export function ChartPlaceholder({
	chartName,
	barCount = DASHBOARD_TOP_ITEM_COUNT,
	isSingleDay,
	rankedLinks,
}: {
	chartName: DashboardChartName
	barCount?: number
	isSingleDay?: boolean
	rankedLinks?: ReactNode
}) {
	// Reserve the final plot's footprint while the request or chart bundle loads.
	const outline = toDashboardChartSkeleton(chartName, barCount, isSingleDay)
	const style =
		chartName === "map"
			? DASHBOARD_MAP_BOX
			: { height: chartName === "bar" ? toDashboardBarChartHeight(barCount) : DASHBOARD_CHART_HEIGHTS[chartName] }
	return (
		<>
			{/* the chart outline for a browser that can draw the interactive chart */}
			<div
				data-chart-skeleton={chartName}
				aria-hidden="true"
				className="hidden text-muted-foreground/20 scripted:block motion-safe:animate-pulse"
				style={style}
			>
				<svg
					aria-hidden="true"
					width="100%"
					height="100%"
					viewBox={outline.viewBox}
					preserveAspectRatio={outline.preserveAspectRatio}
				>
					<path
						d={outline.path}
						strokeWidth={outline.strokeWidth}
						stroke="currentColor"
						strokeLinecap="round"
						strokeLinejoin="round"
						fill={outline.strokeWidth ? "none" : "currentColor"}
					/>
				</svg>
			</div>
			{/* the initial HTML keeps the linked rankings available without scripting */}
			{rankedLinks ? (
				<div className="scripted:hidden">{rankedLinks}</div>
			) : (
				<noscript>
					<p className="text-sm text-muted-foreground">This chart requires JavaScript.</p>
				</noscript>
			)}
		</>
	)
}
