import { type DashboardBar, toDashboardPlayFormat } from "@carlnotes/contracts/dashboards"
import type {
	PlatformDashboardPageRead,
	PlatformDashboardSelection,
	PlatformDashboardWindow,
} from "@carlnotes/contracts/platformDashboard"
import { TOPIC_UPDATES_TITLE } from "@carlnotes/contracts/topicUpdates"
import type { ReactNode } from "react"
import {
	DASHBOARD_CHART_TITLE_EMOJIS,
	DASHBOARD_CHART_TITLES,
	type DashboardChartName,
	type DashboardPoint,
	PLATFORM_DASHBOARD_CHOICES,
} from "../lib/dashboardCharts"
import { DashboardChart, type DashboardProps } from "./Dashboard"

type Props = Pick<DashboardProps, "elements" | "seriesColors" | "onItemPress"> & {
	window: PlatformDashboardWindow
	page?: PlatformDashboardPageRead
	isPending?: boolean
	choices?: Partial<Record<DashboardChartName, PlatformDashboardSelection>>
	reads?: Map<PlatformDashboardSelection, { series?: PlatformDashboardPageRead["series"]; hasFailed: boolean }>
	onSelect?: (name: DashboardChartName, selection: PlatformDashboardSelection) => void
	renderRankedLinks?: (bars: DashboardBar[]) => ReactNode
	focus?: { point: DashboardPoint; playFormat: "audio" | "video" | "both" | null } | null
	onPointFocus?: (value: { point: DashboardPoint; playFormat: "audio" | "video" | "both" | null } | null) => void
}

/** Renders the same five chart cards for the initial shell and for each published window. */
export function PlatformDashboardCharts({
	window,
	page,
	isPending = true,
	choices = {},
	reads,
	onSelect,
	renderRankedLinks,
	focus,
	onPointFocus,
	...dashboardProps
}: Props) {
	// The chart controls, card, chart renderer, and native detail sheet all come from the subject Dashboard.
	const { Rows, PairRow, Section, Select, UpdatesTitle, Paragraph, ParagraphShape, LoadingCard, PointDetail } =
		dashboardProps.elements
	const paragraph = page ? <Paragraph>{page.paragraph}</Paragraph> : isPending && <ParagraphShape />
	const rangeDays = window === "week" ? "7" : "1"
	const rankedLinks = page && (choices.bar ?? "topic") === "topic" ? renderRankedLinks?.(page.series.bars) : undefined
	function chart(name: DashboardChartName) {
		const selection = choices[name] ?? "topic"
		const { series, hasFailed } = reads?.get(selection) ?? { hasFailed: false }
		const playFormat = toDashboardPlayFormat(selection)
		const chartParagraph = name === "bar" ? paragraph : undefined
		const controls = (
			<>
				{name === "bar" && <UpdatesTitle>{TOPIC_UPDATES_TITLE}</UpdatesTitle>}
				<Select
					label={`${DASHBOARD_CHART_TITLES[name]} items`}
					choices={PLATFORM_DASHBOARD_CHOICES}
					value={selection}
					onChange={(value) => onSelect?.(name, value as PlatformDashboardSelection)}
				/>
			</>
		)
		return (
			<Section value={name} title={DASHBOARD_CHART_TITLES[name]} titleEmoji={DASHBOARD_CHART_TITLE_EMOJIS[name]}>
				{!series && !hasFailed ? (
					<LoadingCard chartName={name} isSingleDay={window === "day"} paragraph={chartParagraph} controls={controls} />
				) : (
					<DashboardChart
						key={selection}
						chartName={name}
						series={series ?? null}
						rangeDays={rangeDays}
						showPointMarkers={window === "day"}
						playFormat={playFormat}
						hasFailed={hasFailed}
						emptyText={playFormat ? "No plays yet." : "No visitors yet."}
						controls={controls}
						paragraph={chartParagraph}
						dashboardProps={dashboardProps}
						rankedLinks={rankedLinks}
						onPointFocus={onPointFocus ?? (() => {})}
					/>
				)}
			</Section>
		)
	}

	return (
		<>
			<Rows>
				{chart("bar")}
				<PairRow>
					{chart("pie")}
					{chart("wordCloud")}
				</PairRow>
				{chart("trend")}
				{chart("map")}
			</Rows>
			{PointDetail && (
				<PointDetail
					point={focus?.point ?? null}
					playFormat={focus?.playFormat ?? null}
					onClose={() => onPointFocus?.(null)}
					onItemPress={dashboardProps.onItemPress}
				/>
			)}
		</>
	)
}
