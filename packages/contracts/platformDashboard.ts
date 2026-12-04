// The public platform Dashboard counts completed UTC days. Each chart picks its own series in the same window.
import { z } from "zod"
import { type DashboardBar, dashboardSeries, toDashboardParagraphTitle } from "./dashboards"
import { pageHead } from "./pageHead"
import { toCountLabel } from "./text"
import { DAY_MS, toUtcDay } from "./time"

export const platformDashboardWindows = ["week", "day"] as const
export type PlatformDashboardWindow = (typeof platformDashboardWindows)[number]
export const platformDashboardSelections = ["topic", "finding", "topicPost", "video", "audio"] as const
export type PlatformDashboardSelection = (typeof platformDashboardSelections)[number]

export function isPlatformDashboardWindow(value: string): value is PlatformDashboardWindow {
	return platformDashboardWindows.some((window) => window === value)
}

export function toPlatformDashboardWindowLabel(window: PlatformDashboardWindow): string {
	return window === "week" ? "Weekly" : "Daily"
}

export const PLATFORM_DASHBOARD_WINDOW_CHOICES = platformDashboardWindows.map((value) => ({
	value,
	label: toPlatformDashboardWindowLabel(value),
}))

/** The heading the reader sees for the selected window. */
export function toPlatformDashboardHeading(window: PlatformDashboardWindow): string {
	return `${toPlatformDashboardWindowLabel(window)} Specials`
}

// The window and the series a route reads.
export const platformDashboardParam = z.object({ window: z.enum(platformDashboardWindows) })
export const platformDashboardSeriesParam = platformDashboardParam.extend({
	selection: z.enum(platformDashboardSelections),
})
const platformDashboardSummary = z.object({
	visitorCount: z.number(),
	filmPlayCount: z.number(),
	podcastPlayCount: z.number(),
})
export type PlatformDashboardSummary = z.infer<typeof platformDashboardSummary>
export const EMPTY_PLATFORM_DASHBOARD_SUMMARY: PlatformDashboardSummary = {
	visitorCount: 0,
	filmPlayCount: 0,
	podcastPlayCount: 0,
}

// The version lets charts discover a replacement snapshot between two reads.
export const platformDashboardSeriesRead = z.object({ version: z.string(), series: dashboardSeries })
export const platformDashboardPageRead = platformDashboardSeriesRead.extend({
	head: pageHead,
	summary: platformDashboardSummary,
	paragraph: z.string(),
})
export type PlatformDashboardPageRead = z.infer<typeof platformDashboardPageRead>
export const EMPTY_PLATFORM_DASHBOARD_SERIES = { bars: [], slices: [], words: [], trends: {}, pins: [] }

/** Returns the canonical platform Dashboard path for the window. */
export function toPlatformDashboardPath(window: PlatformDashboardWindow): string {
	return window === "week" ? "/specials" : "/specials/day"
}

/** Resolves only the two platform Dashboard page paths. */
export function toPlatformDashboardWindow(path: string): PlatformDashboardWindow | undefined {
	return platformDashboardWindows.find((window) => toPlatformDashboardPath(window) === path)
}

/** The selected window and its immediately preceding comparison window, inclusive. */
export function toPlatformDashboardWindowBounds(window: PlatformDashboardWindow, lastDay: string) {
	const days = window === "week" ? 7 : 1
	const end = Date.parse(`${lastDay}T00:00:00Z`)
	const dayBefore = (offset: number) => toUtcDay(new Date(end - offset * DAY_MS))
	return {
		days,
		lastDay,
		firstDay: dayBefore(days - 1),
		previousLastDay: dayBefore(days),
		previousFirstDay: dayBefore(2 * days - 1),
	}
}

/** Formats the three counts in the summary strip. */
export function toPlatformDashboardDetails({
	visitorCount,
	filmPlayCount,
	podcastPlayCount,
}: PlatformDashboardSummary): string[] {
	return [
		toCountLabel(visitorCount, "visitor"),
		toCountLabel(filmPlayCount, "film play"),
		toCountLabel(podcastPlayCount, "podcast play"),
	]
}

/** Describes the window while Carl's paragraph is unavailable. */
export function toPlatformDashboardFallback(
	window: PlatformDashboardWindow,
	summary: PlatformDashboardSummary,
	leadingTopic?: DashboardBar,
): string {
	// give readers a public title while the note is pending
	const when = window === "week" ? "Over the last seven days" : "Yesterday"
	const visitors = `${when}, ${toCountLabel(summary.visitorCount, "visitor")} stopped by.`
	const title = leadingTopic && toDashboardParagraphTitle(leadingTopic)
	if (title && leadingTopic) {
		return `${visitors} ${title} led the topics with ${toCountLabel(leadingTopic.count, "visitor")}.`
	}
	return `${visitors} Films had ${toCountLabel(summary.filmPlayCount, "play")} and podcasts had ${summary.podcastPlayCount.toLocaleString()}.`
}
