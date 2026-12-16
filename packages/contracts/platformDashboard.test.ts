import { expect, test } from "bun:test"
import { DASHBOARD_SELECTION_LABELS, toDashboardFallback } from "./dashboards"
import {
	platformDashboardParam,
	platformDashboardSelections,
	platformDashboardSeriesParam,
	platformDashboardWindows,
	toPlatformDashboardDetails,
	toPlatformDashboardFallback,
	toPlatformDashboardPath,
	toPlatformDashboardWindow,
	toPlatformDashboardWindowBounds,
} from "./platformDashboard"
import { toLastCompletedUtcDay } from "./time"

test("only Week and Day round trip, and films precede episodes on every chart", () => {
	// round trip the supported windows
	for (const window of platformDashboardWindows) {
		expect(toPlatformDashboardWindow(toPlatformDashboardPath(window))).toBe(window)
	}
	// check the route and selection boundaries
	expect(toPlatformDashboardWindow("/specials/hour")).toBeUndefined()
	expect(platformDashboardParam.safeParse({ window: "hour" }).success).toBe(false)
	expect(platformDashboardSeriesParam.safeParse({ window: "day", selection: "both" }).success).toBe(false)
	expect(platformDashboardSelections).toEqual(["topic", "finding", "topicPost", "video", "audio"])
})

test("completed UTC windows cross midnight, leap day, month and year boundaries", () => {
	const day = toLastCompletedUtcDay(new Date("2027-01-02T00:00:00Z"))
	expect(toPlatformDashboardWindowBounds("week", day)).toEqual({
		days: 7,
		lastDay: "2027-01-01",
		firstDay: "2026-12-26",
		previousLastDay: "2026-12-25",
		previousFirstDay: "2026-12-19",
	})
	expect(toLastCompletedUtcDay(new Date("2027-01-01T23:59:59.999Z"))).toBe("2026-12-31")
	expect(toPlatformDashboardWindowBounds("day", toLastCompletedUtcDay(new Date("2028-03-01T00:00:00Z")))).toMatchObject(
		{
			days: 1,
			firstDay: "2028-02-29",
			lastDay: "2028-02-29",
			previousFirstDay: "2028-02-28",
		},
	)
})

test("the summary strip uses singular and zero forms", () => {
	const counts = { visitorCount: 1, filmPlayCount: 1, podcastPlayCount: 0 }
	expect(toPlatformDashboardDetails(counts)).toEqual(["1 visitor", "1 film play", "0 podcast plays"])
})

test("each public fallback names only the selected category and its unit", () => {
	// keep the five labels and their singular counts aligned with the chart controls
	const leadingBar = { itemId: "coffee", path: "/topics/coffee", title: "Coffee", count: 1 }
	for (const [selection, category, unit] of [
		["topic", "topics", "visitor"],
		["finding", "findings", "visitor"],
		["topicPost", "posts", "visitor"],
		["video", "films", "play"],
		["audio", "podcast episodes", "play"],
	] as const) {
		expect(toPlatformDashboardFallback("week", selection, leadingBar)).toBe(
			"Over the last seven days, “Coffee” topped the list of " + category + " with 1 " + unit + ".",
		)
		expect(toPlatformDashboardFallback("day", selection)).toBe(
			"Yesterday, there were no " + unit + "s for " + category + ".",
		)
	}
})

test("the shared labels match the public picker and Both describes both playback formats", () => {
	expect(platformDashboardSelections.map((selection) => DASHBOARD_SELECTION_LABELS[selection])).toEqual([
		"Topics",
		"Findings",
		"Posts",
		"Films",
		"Podcast episodes",
	])
	expect(toDashboardFallback("both")).toBe("Over the last year, there were no plays for podcast episodes and films.")
})
