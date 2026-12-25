// the Scan Calendar's read and writes: a range's entries, a Schedule Change's save and its Undo, and the schedule
// card's schedule save. Each write returns what happened
import {
	type ScanCalendarQuery,
	type ScanCalendarResponse,
	type ScanCalendarScanNote,
	type ScanCalendarTopicEstimate,
	type ScheduleChangePayload,
	type ScheduleChangeRefusalReason,
	scanCalendarFeedResponse,
	scanCalendarResponse,
	scanCalendarScanNote,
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
	const calendarReadResponse = await apiClient()
		.api["scan-calendar"].$get({ query }, { init: toReadRequestInit({ isPublic: false, signal }) })
		.catch(() => null)
	return calendarReadResponse?.ok ? readApiResponse(scanCalendarResponse, calendarReadResponse).catch(() => null) : null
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
