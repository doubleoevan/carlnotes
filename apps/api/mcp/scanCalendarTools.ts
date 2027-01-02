// the calendar tools, registered after every earlier tool: read_scan_calendar reads the caller's Scan Calendar with
// the page's read, and the write tools after it change one Scheduled Slot, or all of a Topic's, with the page's writes

import {
	calendarTopicCursor,
	isScanCalendarRange,
	SCAN_CALENDAR_RANGE_MAX_DAYS,
} from "@carlnotes/contracts/scanCalendar"
import { DAY_MS, toTimeZoneDateInstant, UTC_TIME_ZONE } from "@carlnotes/contracts/time"
import { z } from "zod"
import { parseHistoryCursor } from "../scanCalendar/calendarHistory"
import { loadScanCalendar } from "../scanCalendar/scanCalendarRead"
import { CONNECT_ACCOUNT_TEXT } from "./results"
import { toReadResult } from "./scanCalendarResults"
import { registerMoveScanTool, registerSkipScanTool, timeZoneArgument } from "./scanCalendarWriteTools"
import { type RegisterToolsOptions, toJsonResult, toTextResult } from "./toolShapes"

// how many days a read with no dates covers, from now
const SCAN_CALENDAR_TOOL_DAYS = 7

// the line a read says for a range it refuses
const REFUSED_RANGE_TEXT = `The dates must end on or after they start, cover at most ${SCAN_CALENDAR_RANGE_MAX_DAYS} days and fall within a year of today.`

/**
 * Registers read_scan_calendar, move_scan and skip_scan, in that order.
 */
export function registerScanCalendarTools(registerToolsOptions: RegisterToolsOptions): void {
	registerReadScanCalendarTool(registerToolsOptions)
	registerMoveScanTool(registerToolsOptions)
	registerSkipScanTool(registerToolsOptions)
}

// read_scan_calendar: the caller's calendar for the dates named, or the next seven days
function registerReadScanCalendarTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_scan_calendar",
		{
			title: "Read Carl's Calendar",
			description:
				"The caller's Carl's Calendar on CarlNotes: every past and upcoming brew and inspection of the topics they own or edit through a team, with each start as an instant and as a local time, each topic's schedule, the brews and inspections left this month, and the month's estimate for the topics they pay for. It covers the dates named, read in time_zone or UTC, or the next seven days. followed adds the topics they follow. Use it when the user asks Carl or CarlNotes about their schedule, with phrases like what's on my calendar or when does this topic brew next.",
			inputSchema: {
				from: z.iso.date().optional().describe("The first date to read."),
				to: z.iso
					.date()
					.optional()
					.describe(`The last date to read, at most ${SCAN_CALENDAR_RANGE_MAX_DAYS} days after from.`),
				time_zone: timeZoneArgument,
				followed: z.boolean().optional().describe("Add the topics the caller follows, which they cannot change."),
				topic_cursor: calendarTopicCursor
					.optional()
					.describe(
						"Continue Topics with nextTopicCursor and the same dates and filters. Omit the history cursor when changing Topic pages.",
					),
				cursor: z
					.string()
					.min(1)
					.max(1024)
					.optional()
					.describe("Continue past entries with nextCursor and the same dates and filters."),
			},
			annotations: { title: "Read Carl's Calendar", readOnlyHint: true },
		},
		async ({ from, to, time_zone, followed, cursor, topic_cursor }) => {
			// the calendar is an account's own
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT)
			}

			// the range the dates name, or the next seven days
			const now = new Date()
			const range = toReadRange({ from, to, timeZone: time_zone ?? UTC_TIME_ZONE, now })
			if (!range) {
				return toTextResult(REFUSED_RANGE_TEXT, true)
			}

			// Restrict the cursor itself to the bound Topic.
			const after = cursor ? parseHistoryCursor(cursor) : null
			if (cursor && !after) {
				return toTextResult("Invalid calendar cursor.", true)
			}
			// Read the same range and filters on each continuation.
			const scanCalendar = await loadScanCalendar({
				userId: toolCaller.userId,
				from: range.from,
				to: range.to,
				isFollowedShown: followed ?? false,
				...(after && { cursor: after }),
				...(topic_cursor && { topicCursor: topic_cursor }),
				isToolRead: true,
				...(routeTopicId && { routeTopicId }),
				now,
			})
			return toJsonResult(toReadResult(scanCalendar, time_zone ?? null, routeTopicId))
		},
	)
}
// the range a read covers: the named dates from midnight to the midnight after the last, read in a time zone, or the
// next seven days. Null for a range that ends before it starts, runs past the calendar's longest range or reaches past
// a year from now
function toReadRange({
	from,
	to,
	timeZone,
	now,
}: {
	from: string | undefined
	to: string | undefined
	timeZone: string
	now: Date
}): { from: Date; to: Date } | null {
	// the first date's midnight, and the last one's next midnight
	const fromInstant = from ? toTimeZoneDateInstant(from, 0, timeZone) : now
	const toInstant = to
		? toTimeZoneDateInstant(to, 24, timeZone)
		: new Date(fromInstant.getTime() + SCAN_CALENDAR_TOOL_DAYS * DAY_MS)
	return isScanCalendarRange(fromInstant.getTime(), toInstant.getTime(), now.getTime())
		? { from: fromInstant, to: toInstant }
		: null
}
