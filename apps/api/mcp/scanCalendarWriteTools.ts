// the calendar's write tools: move_scan and skip_scan change one Scheduled Slot, or all of a Topic's, with the page's
// writes and their rules. Each reads the schedule version itself, so a caller never names one. Beside them, the time
// time zone argument the read shares

import {
	type ScanCalendarEntryKind,
	type ScheduleChangePayload,
	scheduleChangePayload,
	toScanCalendarEntryKind,
} from "@carlnotes/contracts/scanCalendar"
import { SCAN_CALENDAR_FORBIDDEN_TEXT, toScanCalendarEntryNoun } from "@carlnotes/contracts/scanCalendarRefusals"
import { timeZonePayload, toInstantFromLocalTime } from "@carlnotes/contracts/time"
import type { topics } from "@carlnotes/db/schema/topics"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import type { CallToolResult } from "@modelcontextprotocol/server"
import { z } from "zod"
import { saveScheduleChange } from "../scanCalendar/scheduleChangeSaves"
import { loadSkipScheduleChangeId, undoScheduleChange } from "../scanCalendar/scheduleChangeUndo"
import { loadVisibleTopic } from "./results"
import { toDateLabel, toRejectionText, toStartLabel } from "./scanCalendarResults"
import { type RegisterToolsOptions, topicIdArgument, toStatusResult, toTextResult } from "./toolShapes"
import { toTopicWriteCall } from "./topicEditTools"

// a date and time with no time zone, read in the call's time zone or the Topic's, or an instant with its offset
const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00)?(Z|[+-]\d{2}:\d{2})?$/

// the lines a write tool says where the page says something else: a skip to put back that is not there, and a time
// the payload refuses
const NOT_SKIPPED_TEXT = "That brew isn't skipped."
const OUTSIDE_YEAR_TEXT = "Pick a date and time within a year of today, like 2026-12-30 14:00."

// a slot's date in the Topic's time zone, which the read returns with each upcoming entry
const scheduledSlotDateArgument = z.iso
	.date()
	.describe("The brew's date in the topic's time zone, as the read returns it.")

// the time zone a call reads and writes in, the Topic's own if it names none
export const timeZoneArgument = timeZonePayload
	.optional()
	.describe("An IANA time zone, like America/Los_Angeles. Leave it out for the topic's own zone.")

/**
 * Registers move_scan, which moves one slot to a new time, or all of a Topic's slots from one.
 */
export function registerMoveScanTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"move_scan",
		{
			title: "Move a brew",
			description:
				"Move one scheduled brew or inspection of a CarlNotes topic to a new time, or with all its later ones too, under Carl's Calendar's rules: only the topic's owner and its team may, a daily brew stays on its own day, a weekly one in its own week, a monthly one in its own month, a single brew never moves into the past, and times fall on the quarter hour. Use it when the user asks Carl or CarlNotes to move this brew, with phrases like move this brew to 2 PM or move Friday's brew to Thursday.",
			inputSchema: {
				topic_id: topicIdArgument,
				date: scheduledSlotDateArgument,
				to: z
					.string()
					.regex(LOCAL_DATE_TIME_PATTERN)
					.describe("The new start, like 2026-12-11T14:00 in time_zone or the topic's zone, or an ISO instant."),
				all: z.boolean().optional().describe("Move every later brew to this day and time too."),
				time_zone: timeZoneArgument,
			},
			annotations: { title: "Move a brew", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
		},
		async ({ topic_id, date, to, all, time_zone }) => {
			// a connected account, and a Topic the caller may see
			const topicWriteCall = toTopicWriteCall({ toolCaller, routeTopicId, topicId: topic_id })
			if ("rejectionResult" in topicWriteCall) {
				return topicWriteCall.rejectionResult
			}
			const topic = await loadVisibleTopic(toolCaller, topicWriteCall.topicId)
			if (!topic) {
				return toTextResult(SCAN_CALENDAR_FORBIDDEN_TEXT, true)
			}

			// the new start in the call's time zone or the Topic's, then the page's move or its move of them all
			const timeZone = time_zone ?? topic.scheduledTimeZone
			const movedToInstant = toMovedToInstant(to, timeZone)
			if (Number.isNaN(movedToInstant.getTime())) {
				return toTextResult(OUTSIDE_YEAR_TEXT, true)
			}

			// the page's payload at the version the caller read, which falls within a year of now
			const movedTo = movedToInstant.toISOString()
			const { scheduleVersion } = topic
			const moveScanPayload: ScheduleChangePayload = all
				? { kind: "moveAll", scheduledSlotDate: date, movedTo, timeZone, scheduleVersion }
				: { kind: "move", scheduledSlotDate: date, movedTo, scheduleVersion }
			if (!scheduleChangePayload.safeParse(moveScanPayload).success) {
				return toTextResult(OUTSIDE_YEAR_TEXT, true)
			}

			// the save, or why it did not save
			const saveResult = await saveScheduleChange({
				userId: topicWriteCall.userId,
				topicId: topic.id,
				payload: moveScanPayload,
			})
			const scanCalendarEntryKind = toScanCalendarEntryKind(topic)
			if (saveResult.status !== "saved") {
				return toTextResult(toRejectionText(saveResult, scanCalendarEntryKind), true)
			}

			// the move in the Topic's words, its name fenced as someone's words
			const topicName = toUntrustedFence()(topic.name)
			const entryKindNoun = toScanCalendarEntryNoun(scanCalendarEntryKind)
			const startLabel = toStartLabel(new Date(movedTo), timeZone)
			const savedText = all
				? `All of ${topicName}'s ${entryKindNoun}s moved, from ${startLabel} on.`
				: `Moved ${topicName}'s ${entryKindNoun} of ${toDateLabel(date)} to ${startLabel}.`
			return toStatusResult(savedText, {
				status: "moved",
				topicId: topic.id,
				scheduleChangeId: saveResult.scheduleChangeId,
			})
		},
	)
}

/**
 * Registers skip_scan, which skips one slot, or puts a skipped one back.
 */
export function registerSkipScanTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"skip_scan",
		{
			title: "Skip a brew",
			description:
				"Skip one scheduled brew or inspection of a CarlNotes topic, so Carl does not run it, or put a skipped one back with restore. Only the topic's owner and its team may, and a brew that has started stays. Use it when the user asks Carl or CarlNotes to skip this brew, with phrases like skip Friday's brew or put Friday's brew back.",
			inputSchema: {
				topic_id: topicIdArgument,
				date: scheduledSlotDateArgument,
				restore: z.boolean().optional().describe("Put a skipped brew back."),
			},
			annotations: { title: "Skip a brew", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
		},
		async ({ topic_id, date, restore }) => {
			// a connected account, and a Topic the caller may see
			const topicWriteCall = toTopicWriteCall({ toolCaller, routeTopicId, topicId: topic_id })
			if ("rejectionResult" in topicWriteCall) {
				return topicWriteCall.rejectionResult
			}
			const topic = await loadVisibleTopic(toolCaller, topicWriteCall.topicId)
			if (!topic) {
				return toTextResult(SCAN_CALENDAR_FORBIDDEN_TEXT, true)
			}

			// put a skipped slot back, or skip it, naming the Topic fenced as someone's words
			const { userId } = topicWriteCall
			const scanCalendarEntryKind = toScanCalendarEntryKind(topic)
			const scheduledSlotLabel = `${toUntrustedFence()(topic.name)}'s ${toScanCalendarEntryNoun(scanCalendarEntryKind)} on ${toDateLabel(date)}`
			if (restore) {
				return restoreSkippedScheduledSlot({
					userId,
					topic,
					scheduledSlotDate: date,
					scanCalendarEntryKind,
					scheduledSlotLabel,
				})
			}
			const skipScanPayload: ScheduleChangePayload = {
				kind: "skip",
				scheduledSlotDate: date,
				scheduleVersion: topic.scheduleVersion,
			}
			if (!scheduleChangePayload.safeParse(skipScanPayload).success) {
				return toTextResult(OUTSIDE_YEAR_TEXT, true)
			}

			// the skip, or why it did not save
			const saveResult = await saveScheduleChange({ userId, topicId: topic.id, payload: skipScanPayload })
			if (saveResult.status !== "saved") {
				return toTextResult(toRejectionText(saveResult, scanCalendarEntryKind), true)
			}
			return toStatusResult(`Skipped ${scheduledSlotLabel}.`, {
				status: "skipped",
				topicId: topic.id,
				scheduleChangeId: saveResult.scheduleChangeId,
			})
		},
	)
}

// undo the skip of a slot, which the page's "Put it back" does
async function restoreSkippedScheduledSlot({
	userId,
	topic,
	scheduledSlotDate,
	scanCalendarEntryKind,
	scheduledSlotLabel,
}: {
	userId: string
	topic: typeof topics.$inferSelect
	scheduledSlotDate: string
	scanCalendarEntryKind: ScanCalendarEntryKind
	scheduledSlotLabel: string
}): Promise<CallToolResult> {
	// the slot's skip, if it has one
	const skipScheduleChangeId = await loadSkipScheduleChangeId(topic.id, scheduledSlotDate)
	if (!skipScheduleChangeId) {
		return toTextResult(NOT_SKIPPED_TEXT, true)
	}

	// undo it under the version just read
	const undoResult = await undoScheduleChange({
		userId,
		topicId: topic.id,
		scheduleChangeId: skipScheduleChangeId,
		scheduleVersion: topic.scheduleVersion,
	})
	if (undoResult.status !== "undone") {
		return toTextResult(toRejectionText(undoResult, scanCalendarEntryKind), true)
	}
	return toStatusResult(`${scheduledSlotLabel} is back.`, { status: "restored", topicId: topic.id })
}
// a move's new instant: an ISO instant as itself, or a date and time read in the time zone
function toMovedToInstant(to: string, timeZone: string): Date {
	const [, year, month, day, hour, minute, offset] = LOCAL_DATE_TIME_PATTERN.exec(to) ?? []
	if (offset) {
		return new Date(to)
	}
	return toInstantFromLocalTime(
		{ year: Number(year), month: Number(month), day: Number(day), hour: Number(hour), minute: Number(minute) },
		timeZone,
	)
}
