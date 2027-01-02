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
import { useVisitAction, visitAction } from "../lib/visitActions"
import { toDashboardAiSummaryRefetchInterval } from "./useDashboardSnapshot"

type Options = Pick<DashboardProps, "elements" | "seriesColors" | "onItemPress"> & {
	window: PlatformDashboardWindow
	initialPage?: PlatformDashboardPageRead
	renderRankedLinks?: (bars: DashboardBar[]) => ReactNode
}

/** Loads the window and keeps each chart on the same published snapshot. */
export function usePlatformDashboard({
	window: dashboardWindow,
	initialPage,
	renderRankedLinks,
	...dashboardProps
}: Options) {
	useVisitAction("visit_platform_dashboard_viewed", dashboardWindow, { window: dashboardWindow })
	const client = useQueryClient()
	const [chartChoices, setChartChoices] = useState<Partial<Record<DashboardChartName, PlatformDashboardSelection>>>({})
	const [focus, setFocus] = useState<{ point: DashboardPoint; playFormat: "audio" | "video" | "both" | null } | null>(
		null,
	)
	const page = useQuery({
		queryKey: ["platformDashboard", dashboardWindow, "page"],
		queryFn: ({ signal }) => fetchPlatformDashboardPage(dashboardWindow, signal),
		initialData: initialPage,
		refetchOnMount: !initialPage || !!initialPage.isAiSummaryPending,
		refetchInterval: !chartChoices.bar || chartChoices.bar === "topic" ? toDashboardAiSummaryRefetchInterval : false,
	})
	// A Topics read is already included in the page. Share each other selection between its charts.
	const selections = [...new Set(Object.values(chartChoices))].filter((selection) => selection !== "topic")
	const seriesQueries = useQueries({
		queries: selections.map((selection) => ({
			queryKey: ["platformDashboard", dashboardWindow, selection],
			queryFn: ({ signal }: { signal: AbortSignal }) =>
				fetchPlatformDashboardSeries(dashboardWindow, selection, signal),
			refetchInterval: selection === chartChoices.bar ? toDashboardAiSummaryRefetchInterval : (false as const),
		})),
	})
	const hasVersionChanged =
		!!page.data &&
		seriesQueries.some((seriesQuery) => seriesQuery.data && seriesQuery.data.version !== page.data?.version)
	const pageVersion = page.data?.version
	const [retry, setRetry] = useState({ window: dashboardWindow, version: pageVersion, attempts: 0 })
	const revisionAttempts = retry.window === dashboardWindow && retry.version === pageVersion ? retry.attempts : 0
	useEffect(() => {
		if (!hasVersionChanged) {
			if (retry.attempts) {
				setRetry({ window: dashboardWindow, version: pageVersion, attempts: 0 })
			}
			return
		}
		if (revisionAttempts >= 3) {
			return
		}
		// A newly published window can reach two edge caches at different times.
		const timer = setTimeout(
			() => {
				void client
					.invalidateQueries({ queryKey: ["platformDashboard", dashboardWindow] })
					.then(() => setRetry({ window: dashboardWindow, version: pageVersion, attempts: revisionAttempts + 1 }))
			},
			500 * 2 ** revisionAttempts,
		)
		return () => clearTimeout(timer)
	}, [client, dashboardWindow, pageVersion, hasVersionChanged, revisionAttempts, retry.attempts])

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
		const currentSeriesRead =
			page.data && seriesQuery?.data?.version === page.data.version ? seriesQuery?.data : undefined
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
			if (retry.attempts) {
				setRetry({ window: dashboardWindow, version: pageVersion, attempts: 0 })
			}
			return client.invalidateQueries({ queryKey: ["platformDashboard", dashboardWindow] })
		},
		charts: (
			<PlatformDashboardCharts
				{...dashboardProps}
				onItemPress={(dashboardItemPath) => {
					visitAction("visit_platform_dashboard_result_opened", { window: dashboardWindow })
					dashboardProps.onItemPress(dashboardItemPath)
				}}
				window={dashboardWindow}
				page={page.data}
				isPending={page.isPending}
				choices={chartChoices}
				reads={reads}
				renderRankedLinks={renderRankedLinks}
				focus={focus}
				onPointFocus={setFocus}
				onSelect={(dashboardChoiceName, dashboardSelection) => {
					if ((chartChoices[dashboardChoiceName] ?? "topic") !== dashboardSelection) {
						visitAction("visit_platform_dashboard_selection_changed", {
							window: dashboardWindow,
							selection: dashboardSelection,
							kind: dashboardChoiceName,
						})
					}
					setChartChoices((currentDashboardChoices) => ({
						...currentDashboardChoices,
						[dashboardChoiceName]: dashboardSelection,
					}))
				}}
			/>
		),
	}
}
