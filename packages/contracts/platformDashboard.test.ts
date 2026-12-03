import { expect, test } from "bun:test"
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
	for (const window of platformDashboardWindows) {
		expect(toPlatformDashboardWindow(toPlatformDashboardPath(window))).toBe(window)
	}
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

test("strip and fallback count visitors and starts with singular and zero forms", () => {
	const counts = { visitorCount: 1, filmPlayCount: 1, podcastPlayCount: 0 }
	expect(toPlatformDashboardDetails(counts)).toEqual(["1 visitor", "1 film play", "0 podcast plays"])
	expect(toPlatformDashboardFallback("day", counts)).toBe(
		"Yesterday, 1 visitor stopped by. Films had 1 play and podcasts had 0.",
	)
	expect(toPlatformDashboardFallback("week", { ...counts, podcastPlayCount: 4284 })).toContain((4284).toLocaleString())
})
