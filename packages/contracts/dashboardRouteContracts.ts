// the Dashboard routes the app reaches

import { z } from "zod"
import type { ApiRouteContract } from "./apiRouteContracts"
import { dashboardParam, dashboardQuery, dashboardResponse } from "./dashboards"
import { platformDashboardSeriesParam, platformDashboardSeriesRead } from "./platformDashboard"

// the entries, in client module order
export const dashboardRouteContracts: Record<string, ApiRouteContract> = {
	"dashboardClient.fetchPlatformDashboardSeries": {
		method: "GET",
		path: "/api/platform-dashboard/:window/:selection",
		params: platformDashboardSeriesParam,
		response: platformDashboardSeriesRead,
	},
	// a Dashboard screen's snapshot for one chart selection
	"dashboardClient.fetchDashboard": {
		method: "GET",
		path: "/api/dashboards/:dashboardKind/:subjectId",
		params: dashboardParam,
		query: dashboardQuery,
		// Keep the released mobile reader working through the transition.
		response: dashboardResponse.extend({ paragraph: z.string().nullable() }),
	},
}
