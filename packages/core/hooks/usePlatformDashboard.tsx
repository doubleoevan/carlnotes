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
		refetchOnMount: !initialPage,
	})
	// A Topics read is already included in the page. Share each other selection between its charts.
	const selections = [...new Set(Object.values(choices))].filter((selection) => selection !== "topic")
	const results = useQueries({
		queries: selections.map((selection) => ({
			queryKey: ["platformDashboard", window, page.data?.version, selection],
			queryFn: ({ signal }: { signal: AbortSignal }) => fetchPlatformDashboardSeries(window, selection, signal),
			enabled: !!page.data,
		})),
	})
	const hasVersionChanged = results.some((result) => result.data && result.data.version !== page.data?.version)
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
		{ series?: PlatformDashboardPageRead["series"]; hasFailed: boolean }
	>()
	reads.set("topic", { series: page.data?.series, hasFailed: page.isError })
	selections.forEach((selection, index) => {
		const result = results[index]
		reads.set(selection, {
			series: result?.data?.version === page.data?.version ? result?.data?.series : undefined,
			hasFailed:
				page.isError || !!result?.isError || (revisionAttempts >= 3 && result?.data?.version !== page.data?.version),
		})
	})
	return {
		page: page.data,
		isPending: page.isPending,
		isRefreshing: page.isRefetching || results.some((result) => result.isRefetching),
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
				onSelect={(name, selection) => setChoices((current) => ({ ...current, [name]: selection }))}
			/>
		),
	}
}
