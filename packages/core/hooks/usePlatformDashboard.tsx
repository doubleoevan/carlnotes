// Both apps choose a series independently in each chart. Charts with the same choice share their query.
import { fetchPlatformDashboardSeries } from "@carlnotes/client/dashboardClient"
import { fetchPlatformDashboardPage } from "@carlnotes/client/pageReadClient"
import type { DashboardBar } from "@carlnotes/contracts/dashboards"
import type {
	PlatformDashboardPageRead,
	PlatformDashboardSelection,
	PlatformDashboardWindow,
} from "@carlnotes/contracts/platformDashboard"
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useState } from "react"
import type { DashboardProps } from "../components/Dashboard"
import { PlatformDashboardCharts } from "../components/PlatformDashboardCharts"
import type { DashboardChartName, DashboardPoint } from "../lib/dashboardCharts"
import { toDashboardAiSummaryRefetchInterval } from "./useDashboardSnapshot"

type Options = Pick<DashboardProps, "elements" | "seriesColors" | "onItemPress"> & {
	window: PlatformDashboardWindow
	initialPage?: PlatformDashboardPageRead
	renderRankedLinks?: (bars: DashboardBar[]) => ReactNode
}

/** Loads the window and keeps each chart on the same published snapshot. */
export function usePlatformDashboard({ window, initialPage, renderRankedLinks, ...dashboardProps }: Options) {
	const client = useQueryClient()
	const [choices, setChoices] = useState<Partial<Record<DashboardChartName, PlatformDashboardSelection>>>({})
	const [focus, setFocus] = useState<{ point: DashboardPoint; playFormat: "audio" | "video" | "both" | null } | null>(
		null,
	)
	const page = useQuery({
		queryKey: ["platformDashboard", window, "page"],
		queryFn: ({ signal }) => fetchPlatformDashboardPage(window, signal),
		initialData: initialPage,
		refetchOnMount: !initialPage || !!initialPage.isAiSummaryPending,
		refetchInterval: !choices.bar || choices.bar === "topic" ? toDashboardAiSummaryRefetchInterval : false,
	})
	// A Topics read is already included in the page. Share each other selection between its charts.
	const selections = [...new Set(Object.values(choices))].filter((selection) => selection !== "topic")
	const seriesQueries = useQueries({
		queries: selections.map((selection) => ({
			queryKey: ["platformDashboard", window, page.data?.version, selection],
			queryFn: ({ signal }: { signal: AbortSignal }) => fetchPlatformDashboardSeries(window, selection, signal),
			enabled: !!page.data,
			refetchInterval: selection === choices.bar ? toDashboardAiSummaryRefetchInterval : (false as const),
		})),
	})
	const hasVersionChanged = seriesQueries.some(
		(seriesQuery) => seriesQuery.data && seriesQuery.data.version !== page.data?.version,
	)
	const [revisionAttempts, setRevisionAttempts] = useState(0)
	useEffect(() => {
		if (!hasVersionChanged) {
			setRevisionAttempts(0)
			return
		}
		if (revisionAttempts >= 3) {
			return
		}
		// A newly published window can reach two edge caches at different times.
		const timer = setTimeout(
			() => {
				void client
					.invalidateQueries({ queryKey: ["platformDashboard", window] })
					.then(() => setRevisionAttempts((n) => n + 1))
			},
			500 * 2 ** revisionAttempts,
		)
		return () => clearTimeout(timer)
	}, [client, window, hasVersionChanged, revisionAttempts])

	// Publish only reads from this page version. An out-of-date chart waits for its replacement.
	const reads = new Map<
		PlatformDashboardSelection,
		{
			series?: PlatformDashboardPageRead["series"]
			aiSummary?: string | null
			chartSummary?: string
			hasFailed: boolean
		}
	>()
	reads.set("topic", {
		series: page.data?.series,
		aiSummary: page.data?.aiSummary,
		chartSummary: page.data?.chartSummary,
		hasFailed: page.isError,
	})
	selections.forEach((selection, index) => {
		// match each AI summary and its series to the page version
		const seriesQuery = seriesQueries[index]
		const currentSeriesRead = seriesQuery?.data?.version === page.data?.version ? seriesQuery?.data : undefined
		reads.set(selection, {
			series: currentSeriesRead?.series,
			aiSummary: currentSeriesRead?.aiSummary,
			chartSummary: currentSeriesRead?.chartSummary,
			hasFailed:
				page.isError ||
				!!seriesQuery?.isError ||
				(revisionAttempts >= 3 && seriesQuery?.data?.version !== page.data?.version),
		})
	})
	return {
		page: page.data,
		isPending: page.isPending,
		isRefreshing: page.isRefetching || seriesQueries.some((seriesQuery) => seriesQuery.isRefetching),
		refresh: () => {
			setRevisionAttempts(0)
			return client.invalidateQueries({ queryKey: ["platformDashboard", window] })
		},
		charts: (
			<PlatformDashboardCharts
				{...dashboardProps}
				window={window}
				page={page.data}
				isPending={page.isPending}
				choices={choices}
				reads={reads}
				renderRankedLinks={renderRankedLinks}
				focus={focus}
				onPointFocus={setFocus}
				onSelect={(name, selection) => setChoices((currentChoices) => ({ ...currentChoices, [name]: selection }))}
			/>
		),
	}
}
