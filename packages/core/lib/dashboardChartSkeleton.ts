// The outlines of the five Specials charts while their values are on the way.
import { DASHBOARD_TOP_ITEM_COUNT } from "@carlnotes/contracts/dashboards"
import type { DashboardChartName } from "./dashboardCharts"

// Widths of the three count labels beside the Specials heading, in reading order.
export const PLATFORM_DASHBOARD_COUNT_SKELETON_WIDTHS = [68, 90, 118] as const

type ChartOutline = {
	viewBox: string
	path: string
	strokeWidth: number
	preserveAspectRatio: "none" | "xMidYMid meet"
}

// A ring matches Slices, short strokes stand in for titles in Poetry, and the map shows land without count pins.
const outlines: Record<Exclude<DashboardChartName, "bar">, ChartOutline> = {
	pie: {
		viewBox: "0 0 260 260",
		path: "M130 49 A81 81 0 1 1 49 130 M49 130 A81 81 0 0 1 130 49",
		strokeWidth: 45,
		preserveAspectRatio: "xMidYMid meet",
	},
	wordCloud: {
		viewBox: "0 0 300 200",
		path: "M110 57h37 M169 57h24 M75 79h45 M141 79h69 M48 102h62 M134 102h78 M232 102h22 M77 125h69 M169 125h52 M111 148h35 M170 148h20",
		strokeWidth: 12,
		preserveAspectRatio: "xMidYMid meet",
	},
	trend: {
		viewBox: "0 0 320 160",
		path: "M12 145H310 M18 104L66 88 114 96 162 61 210 76 258 52 305 65 M18 119L66 126 114 111 162 118 210 98 258 106 305 92",
		strokeWidth: 3,
		preserveAspectRatio: "none",
	},
	map: {
		viewBox: "0 0 320 165",
		path: "M16 36L48 17 77 22 97 35 88 49 67 54 59 74 46 69 31 51Z M74 73L99 79 114 96 104 119 84 145 81 117 72 96Z M130 52L150 34 183 22 227 24 266 38 283 52 263 62 242 59 232 80 213 72 205 58 185 66 173 54 152 61Z M142 68L166 64 185 80 174 105 159 122 147 104 136 81Z M242 111L264 101 284 114 278 129 250 131 236 121Z",
		strokeWidth: 0,
		preserveAspectRatio: "xMidYMid meet",
	},
}

// The browser's bar chart reserves 32 pixels per ranked item and 24 pixels for the axis.
export function toDashboardBarChartHeight(count: number): number {
	return count * 32 + 24
}

/** Gives both platforms the same decorative geometry, independent of real ranks or counts. */
export function toDashboardChartSkeleton(
	chartName: DashboardChartName,
	barCount = DASHBOARD_TOP_ITEM_COUNT,
	isSingleDay = false,
): ChartOutline {
	if (chartName === "trend" && isSingleDay) {
		return { ...outlines.trend, path: "M160 49h0.01 M160 75h0.01 M160 103h0.01", strokeWidth: 9 }
	}
	if (chartName !== "bar") {
		return outlines[chartName]
	}

	// Each bar has a title on its left, with the longest bar at the top as in Popular.
	const rows = Array.from({ length: barCount }, (_, i) => {
		const y = i * 24 + 12
		return `M5 ${y}h${49 + (i % 3) * 8} M86 ${y}h${192 - i * 14}`
	})
	return {
		viewBox: `0 0 296 ${Math.max(barCount, 1) * 24}`,
		path: rows.join(" "),
		strokeWidth: 8,
		preserveAspectRatio: "none",
	}
}
