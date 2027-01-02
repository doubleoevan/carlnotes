// the Scan Calendar's read and writes: a range's entries, a Schedule Change's save and its Undo, and the schedule
// card's schedule save. Each write returns what happened
import {
	CALENDAR_STATUS_PAGE_SIZE,
	type CalendarStatusEntry,
	calendarStatusResponse,
	type ScanCalendarQuery,
	type ScanCalendarResponse,
	type ScanCalendarScanNote,
	type ScanCalendarTopicEstimate,
	type ScheduleChangePayload,
	type ScheduleChangeRefusalReason,
	scanCalendarFeedResponse,
	scanCalendarHistory,
	scanCalendarResponse,
	scanCalendarScanNote,
	scanCalendarTopicPage,
	scheduleChangeRefusedResponse,
	scheduleChangeSavedResponse,
	scheduleSavedResponse,
	type TopicSchedulePayload,
} from "@carlnotes/contracts/scanCalendar"
import { type ApiResponse, apiClient, readApiResponse, toReadRequestInit } from "./apiClient"

// read a range's entries, or null if the read fails or the caller aborts it
export async function fetchScanCalendar(
	query: ScanCalendarQuery,
	signal?: AbortSignal,
): Promise<ScanCalendarResponse | null> {
	// Keep the first page's upcoming starts and totals. Fail the whole read if any later page fails.
	const init = toReadRequestInit({ isPublic: false, signal })
	const client = apiClient().api["scan-calendar"]
	const firstResponse = await client.$get({ query }, { init }).catch(() => null)
	// Require a valid first page before following either cursor.
	const calendar = firstResponse?.ok
		? await readApiResponse(scanCalendarResponse, firstResponse).catch(() => null)
		: null
	if (!calendar) {
		return null
	}
	// Retain the complete month's totals from the first page.
	while (calendar.nextTopicCursor) {
		const topicResponse = await client.topics
			.$get({ query: { ...query, topicCursor: calendar.nextTopicCursor } }, { init })
			.catch(() => null)
		// Reject a missing page or a cursor that would repeat this read.
		const topicPage = topicResponse?.ok
			? await readApiResponse(scanCalendarTopicPage, topicResponse).catch(() => null)
			: null
		if (!topicPage || topicPage.nextTopicCursor === calendar.nextTopicCursor) {
			return null
		}

		// Keep every card and its upcoming entries available together.
		calendar.topics.push(...topicPage.topics)
		calendar.entries.push(...topicPage.entries)
		calendar.nextTopicCursor = topicPage.nextTopicCursor
	}

	// Continue with the same range, followed filter and abort signal.
	while (calendar.nextCursor) {
		const historyResponse = await client.history
			.$get({ query: { ...query, cursor: calendar.nextCursor } }, { init })
			.catch(() => null)
		// Stop a stale history cursor from reloading the same entries.
		const historyPage = historyResponse?.ok
			? await readApiResponse(scanCalendarHistory, historyResponse).catch(() => null)
			: null
		if (!historyPage || historyPage.nextCursor === calendar.nextCursor) {
			return null
		}

		// Merge the history into the same chronological list on web and mobile.
		calendar.entries.push(...historyPage.entries)
		calendar.nextCursor = historyPage.nextCursor
	}
	calendar.entries.sort((a, b) => a.startsAt.localeCompare(b.startsAt))
	return calendar
}

/** Read all running pairs in bounded pages. Never treat a failed page as a completion. */
export async function fetchRunningCalendarEntries(
	entries: CalendarStatusEntry[],
	signal?: AbortSignal,
): Promise<CalendarStatusEntry[] | null> {
	const runningEntries: CalendarStatusEntry[] = []
	const init = toReadRequestInit({ isPublic: false, signal })
	for (let start = 0; start < entries.length; start += CALENDAR_STATUS_PAGE_SIZE) {
		// Stop sending pages when the calendar closes.
		if (signal?.aborted) {
			return null
		}
		// Send only the requested Topic IDs and kinds.
		const statusBatch = entries.slice(start, start + CALENDAR_STATUS_PAGE_SIZE)
		const statusResponse = await apiClient()
			.api["scan-calendar"].status.$post({ json: { entries: statusBatch } }, { init })
			.catch(() => null)
		// Discard partial results when a page fails.
		const calendarStatus = statusResponse?.ok
			? await readApiResponse(calendarStatusResponse, statusResponse).catch(() => null)
			: null
		if (!calendarStatus) {
			return null
		}
		// Keep each running entry for the next calendar refresh.
		runningEntries.push(...calendarStatus.running)
	}
	return runningEntries
}

// read the user's private feed url, created on the first read, or null if the read fails or the caller aborts it
export async function fetchScanCalendarFeedUrl(signal?: AbortSignal): Promise<string | null> {
	const feedUrlResponse = await apiClient()
		.api["scan-calendar"].feed.$get(undefined, { init: toReadRequestInit({ isPublic: false, signal }) })
		.catch(() => null)
	return feedUrlResponse?.ok ? readFeedUrl(feedUrlResponse) : null
}

// replace the user's feed url and return the new one, or null if the reset fails
export async function sendResetScanCalendarFeed(): Promise<string | null> {
	const feedResetResponse = await apiClient()
		.api["scan-calendar"].feed.reset.$post()
		.catch(() => null)
	return feedResetResponse?.ok ? readFeedUrl(feedResetResponse) : null
}

// the feed url a response holds, or null if it holds none
function readFeedUrl(response: ApiResponse): Promise<string | null> {
	return readApiResponse(scanCalendarFeedResponse, response)
		.then(({ feedUrl }) => feedUrl)
		.catch(() => null)
}

// read a past Scan's note with its row, which its calendar entry opens, or null if the read fails
export async function fetchScanCalendarScanNote(scanId: string): Promise<ScanCalendarScanNote | null> {
	const scanNoteResponse = await apiClient()
		.api.scans[":id"].$get({ param: { id: scanId } })
		.catch(() => null)
	return scanNoteResponse?.ok ? readApiResponse(scanCalendarScanNote, scanNoteResponse).catch(() => null) : null
}

// a write the server did not save: a refusal with its reason, a stale read, a daily frequency past the owner's limit,
// a user who may not edit the Topic, or any other failure
export type ScheduleWriteRejection =
	| { status: "refused"; reason: ScheduleChangeRefusalReason }
	| { status: "conflict" }
	| { status: "dailyTopicLimit"; dailyTopicLimit: number }
	| { status: "forbidden" }
	| { status: "failed" }

// a saved write: the Topic's new schedule version, and its new estimate for its payer
export type ScheduleWriteSaved = {
	status: "saved"
	scheduleVersion: number
	topicEstimate: ScanCalendarTopicEstimate | null
}

// save a move or a skip of one Scheduled Slot, or a move of them all, and return its id for Undo
export async function sendScheduleChange(
	topicId: string,
	payload: ScheduleChangePayload,
): Promise<(ScheduleWriteSaved & { scheduleChangeId: string }) | ScheduleWriteRejection> {
	return toScheduleWriteResult(
		() => apiClient().api.topics[":id"]["schedule-changes"].$post({ param: { id: topicId }, json: payload }),
		async (response) => ({ status: "saved", ...(await readApiResponse(scheduleChangeSavedResponse, response)) }),
	)
}

// undo a Schedule Change, for Undo and "Put it back"
export async function sendUndoScheduleChange(
	topicId: string,
	scheduleChangeId: string,
	scheduleVersion: number,
): Promise<ScheduleWriteSaved | ScheduleWriteRejection> {
	return toScheduleWriteResult(
		() =>
			apiClient().api.topics[":id"]["schedule-changes"][":scheduleChangeId"].$delete({
				param: { id: topicId, scheduleChangeId },
				json: { scheduleVersion },
			}),
		async (response) => ({ status: "saved", ...(await readApiResponse(scheduleSavedResponse, response)) }),
	)
}

// save the schedule card's schedule fields
export async function sendTopicSchedule(
	topicId: string,
	payload: TopicSchedulePayload,
): Promise<ScheduleWriteSaved | ScheduleWriteRejection> {
	return toScheduleWriteResult(
		() => apiClient().api.topics[":id"].schedule.$patch({ param: { id: topicId }, json: payload }),
		async (response) => ({ status: "saved", ...(await readApiResponse(scheduleSavedResponse, response)) }),
	)
}

// send a schedule write and read its response. A write that never reached the server, one whose body could not be
// read, and one with a status the calendar has no words for are failures
async function toScheduleWriteResult<Saved>(
	request: () => Promise<ApiResponse>,
	readSaved: (response: ApiResponse) => Promise<Saved>,
): Promise<Saved | ScheduleWriteRejection> {
	// a write that never reached the server
	const writeResponse = await request().catch((error: unknown) => {
		console.error("schedule write failed to reach the server", error)
		return null
	})
	if (!writeResponse) {
		return { status: "failed" }
	}

	// a body that cannot be read ends as a failure, as an unreachable server does
	return readScheduleWriteResponse(writeResponse, readSaved).catch((error: unknown) => {
		console.error("schedule write response could not be read", error)
		return { status: "failed" as const }
	})
}

// read a schedule write's response: the saved body, a refusal's reason, a conflict, a forbidden write, a daily
// frequency past the plan's limit, or any other failure
async function readScheduleWriteResponse<Saved>(
	response: ApiResponse,
	readSaved: (response: ApiResponse) => Promise<Saved>,
): Promise<Saved | ScheduleWriteRejection> {
	// a saved write reads its body
	if (response.ok) {
		return readSaved(response)
	}

	// a refusal names its reason, and a conflict reads the calendar again
	if (response.status === 422) {
		return { status: "refused", reason: (await readApiResponse(scheduleChangeRefusedResponse, response)).reason }
	}
	if (response.status === 409) {
		return { status: "conflict" }
	}

	// a forbidden write names nothing
	if (response.status === 403) {
		return { status: "forbidden" }
	}

	// a daily frequency past the plan's limit, and any other failure
	const body = (await response.json().catch(() => null)) as { dailyTopicLimit?: number } | null
	if (response.status === 429 && typeof body?.dailyTopicLimit === "number") {
		return { status: "dailyTopicLimit", dailyTopicLimit: body.dailyTopicLimit }
	}
	console.error(`schedule write failed: ${response.status}`)
	return { status: "failed" }
}
