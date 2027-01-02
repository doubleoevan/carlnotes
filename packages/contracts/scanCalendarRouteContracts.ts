// the Scan Calendar routes the app reaches: a range's entries, the feed url and its reset, a past Scan's note, a
// Schedule Change's save and its Undo, and the schedule card's schedule save

import type { ApiRouteContract } from "./apiRouteContracts"
import { idParam } from "./routeShapes"
import {
	calendarStatusRequest,
	calendarStatusResponse,
	scanCalendarFeedResponse,
	scanCalendarHistory,
	scanCalendarHistoryQuery,
	scanCalendarQuery,
	scanCalendarResponse,
	scanCalendarScanNote,
	scanCalendarTopicPage,
	scanCalendarTopicsQuery,
	scheduleChangePayload,
	scheduleChangeSavedResponse,
	scheduleSavedResponse,
	topicSchedulePayload,
	undoScheduleChangePayload,
} from "./scanCalendar"

// the entries, in client module order
export const scanCalendarRouteContracts: Record<string, ApiRouteContract> = {
	// the reads
	"scanCalendarClient.fetchScanCalendar": {
		method: "GET",
		path: "/api/scan-calendar",
		query: scanCalendarQuery,
		response: scanCalendarResponse,
	},
	"scanCalendarClient.fetchScanCalendar#topics": {
		method: "GET",
		path: "/api/scan-calendar/topics",
		query: scanCalendarTopicsQuery,
		response: scanCalendarTopicPage,
	},
	"scanCalendarClient.fetchScanCalendar#history": {
		method: "GET",
		path: "/api/scan-calendar/history",
		query: scanCalendarHistoryQuery,
		response: scanCalendarHistory,
	},
	"scanCalendarClient.fetchRunningCalendarEntries": {
		method: "POST",
		path: "/api/scan-calendar/status",
		body: { json: calendarStatusRequest },
		response: calendarStatusResponse,
	},
	"scanCalendarClient.fetchScanCalendarFeedUrl": {
		method: "GET",
		path: "/api/scan-calendar/feed",
		response: scanCalendarFeedResponse,
	},
	"scanCalendarClient.sendResetScanCalendarFeed": {
		method: "POST",
		path: "/api/scan-calendar/feed/reset",
		response: scanCalendarFeedResponse,
	},
	"scanCalendarClient.fetchScanCalendarScanNote": {
		method: "GET",
		path: "/api/scans/:id",
		params: idParam,
		response: scanCalendarScanNote,
	},
	// the writes, whose refusals, conflicts and limits come back as errors the client words
	"scanCalendarClient.sendScheduleChange": {
		method: "POST",
		path: "/api/topics/:id/schedule-changes",
		params: idParam,
		body: { json: scheduleChangePayload },
		response: scheduleChangeSavedResponse,
	},
	"scanCalendarClient.sendUndoScheduleChange": {
		method: "DELETE",
		path: "/api/topics/:id/schedule-changes/:scheduleChangeId",
		params: idParam.extend({ scheduleChangeId: idParam.shape.id }),
		body: { json: undoScheduleChangePayload },
		response: scheduleSavedResponse,
	},
	"scanCalendarClient.sendTopicSchedule": {
		method: "PATCH",
		path: "/api/topics/:id/schedule",
		params: idParam,
		body: { json: topicSchedulePayload },
		response: scheduleSavedResponse,
	},
}
