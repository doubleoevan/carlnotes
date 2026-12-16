// the dashboard AI summary eval's promptfoo provider, which runs the AI summary writer under test

import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import type { PlatformDashboardSummary, PlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { toDashboardAiSummaryLines, writeDashboardAiSummaries } from "@carlnotes/pipeline/dashboardAiSummary"
import {
	toPlatformDashboardFacts,
	writePlatformDashboardAiSummaries,
} from "@carlnotes/pipeline/platformDashboardAiSummary"
import type { ApiProvider, CallApiContextParams, ProviderResponse } from "promptfoo"
import type { DashboardAiSummaryCase } from "./dashboardAiSummaryCases"

// the variables that a case gives the writer
type DashboardAiSummaryVariables = Omit<DashboardAiSummaryCase, "description" | "rubric">

// the writer under test. its output is the AI summary
export const dashboardAiSummaryWriter: ApiProvider = {
	id: () => "dashboard-ai-summary-writer",
	callApi: writeCaseAiSummary,
}

// write one case's AI summary through the app's own writer
async function writeCaseAiSummary(_renderedPrompt: string, context?: CallApiContextParams): Promise<ProviderResponse> {
	if (context?.vars?.window) {
		// read the platform windows and optional topic series
		const { window, current, previous, topicSeries } = context.vars as {
			window: PlatformDashboardWindow
			current: PlatformDashboardSummary
			previous: PlatformDashboardSummary
			topicSeries?: DashboardSeries
		}
		// derive the platform facts for the writer
		const facts = toPlatformDashboardFacts(window, current, previous, topicSeries ? { topic: topicSeries } : undefined)
		return {
			output: (await writePlatformDashboardAiSummaries(window, facts))?.topic ?? "",
		}
	}
	const dashboardAiSummaryVariables = context?.vars as DashboardAiSummaryVariables
	const { summary, ...seriesVariables } = dashboardAiSummaryVariables
	const chart = toDashboardAiSummaryLines({ summary, series: toCaseSeries(seriesVariables) })
	const aiSummaries = await writeDashboardAiSummaries({ summary, charts: [chart] })
	return { output: aiSummaries[chart.selection] ?? "" }
}

/**
 * Returns a case's series: a year trend with each period's count on its last day, and a pin per place, most people
 * first.
 */
export function toCaseSeries({
	lastPeriodCount,
	priorPeriodCount,
	places,
	rankedTitle,
}: Omit<DashboardAiSummaryVariables, "summary">): DashboardSeries {
	const counts = Array.from({ length: 60 }, (_, i) => (i === 29 ? priorPeriodCount : i === 59 ? lastPeriodCount : 0))
	const pins = places.map(({ country, region, city }, i) => ({
		placeLevel: city ? ("city" as const) : ("country" as const),
		country,
		region: region ?? null,
		city: city ?? null,
		latitude: null,
		longitude: null,
		peopleCount: places.length - i,
		count: places.length - i,
		items: [],
	}))
	return {
		bars: rankedTitle ? [{ itemId: "item-1", path: "/fictional", title: rankedTitle, count: 35 }] : [],
		slices: [],
		trends: {
			"90": {
				days: counts.map((_, i) => `day-${i}`),
				daysPerPoint: 1,
				lines: [{ key: "all", title: "", path: null, counts }],
			},
		},
		words: [],
		pins,
	}
}
