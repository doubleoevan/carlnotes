// a bar chart that starts narrow counts its axis in full steps once it widens
import { expect, test } from "bun:test"
import { BarChart } from "echarts/charts"
import { GridComponent } from "echarts/components"
import { init, use } from "echarts/core"
import { SVGRenderer } from "echarts/renderers"
import { BAR_CHART_MEDIA } from "./DashboardBarChart"

use([BarChart, GridComponent, SVGRenderer])

// the axis goes from 100 a step on a phone to 50 a step on a wide chart
test("a widened bar chart drops the phone's axis steps", () => {
	// a chart drawn at a phone's width
	const chart = init(null, null, { renderer: "svg", ssr: true, width: 375, height: 300 })
	const baseOption = {
		animation: false,
		xAxis: { type: "value" },
		yAxis: { type: "category", data: ["LLM tooling"] },
		series: [{ type: "bar", data: [240] }],
	}
	chart.setOption({ baseOption, media: BAR_CHART_MEDIA })
	expect(chart.renderToSVGString()).not.toContain(">50<")

	// the same chart after its box widens
	chart.resize({ width: 1280 })
	expect(chart.renderToSVGString()).toContain(">50<")
	chart.dispose()
})
