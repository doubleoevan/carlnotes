import { packageSkill } from "./packageSkills"
// the Scan Calendar's shapes: what a Schedule Change records for Undo, the requests that save and undo one
// and that save the schedule card's schedule fields, why a request is refused, and the calendar read with its entries

import { z } from "zod"
import {
	daysOfWeek,
	frequencies,
	inspectionKinds,
	scheduledInspectionFrequencies,
	scheduledSlotChangeKinds,
	topicKinds,
	weeksOfMonth,
} from "./enums"
import { podcastEpisodeSummary } from "./podcast"
import { profileIdentity } from "./profiles"
import type { ScheduledSlotChange } from "./scanSchedule"
import { scanNote } from "./scanSourceResults"
import { type MovedSchedule, scheduleChangeRefusals } from "./scheduleChangeRules"
import { DAY_MS, timeZonePayload } from "./time"
import { displayEnum } from "./tolerantReads"
import { topicImageUrls } from "./topicImages"
import { isInspectionTopic, type TopicKindFields } from "./topicKinds"
import { scheduleVersionPayload, updateTopicPayload } from "./topicPayloads"
import { topicScan } from "./topics"

/** The Scan Calendar's page, which customer copy calls Carl's Calendar. */
export const SCAN_CALENDAR_PATH = "/calendar"

// a move or a skip of one Scheduled Slot, with the new instant as an ISO string, null for a skip
export type StoredScheduledSlotChange = Omit<ScheduledSlotChange, "movedTo"> & { movedTo: string | null }

// what Undo restores: the move or skip of the same slot that a change replaced, or for a move of them all the schedule
// before it and the moves its save cleared. A schedule stored before biweekly Topics names no week start
export type ScheduleChangePrevious =
	| { replacedScheduleChange: StoredScheduledSlotChange | null }
	| {
			schedule: Omit<MovedSchedule, "scheduledWeekStart"> & Partial<Pick<MovedSchedule, "scheduledWeekStart">>
			clearedScheduleChanges: StoredScheduledSlotChange[]
	  }

// a Scheduled Slot's date in the Topic's time zone, and a moved slot's new instant
const scheduledSlotDatePayload = z.iso.date()
const movedToPayload = z.iso.datetime()

// the farthest a calendar read or a Schedule Change reaches from now, either way
const SCAN_CALENDAR_WINDOW_MS = 366 * DAY_MS

// whether an instant falls within a year of now, the only span a read projects or a write names
function isWithinScanCalendarWindow(instantMs: number, nowMs = Date.now()): boolean {
	return Math.abs(instantMs - nowMs) <= SCAN_CALENDAR_WINDOW_MS
}

// a Schedule Change's slot date and new instant, each within a year of now
const changedScheduledSlotDatePayload = scheduledSlotDatePayload.refine(
	(scheduledSlotDate) => isWithinScanCalendarWindow(Date.parse(scheduledSlotDate)),
	"the slot must fall within a year of today",
)
const changedMovedToPayload = movedToPayload.refine(
	(movedTo) => isWithinScanCalendarWindow(Date.parse(movedTo)),
	"the new time must fall within a year of today",
)

// the request that saves a Schedule Change: a move of one slot to a new instant, a skip of one, or a move of them all
// from a drop, read in the time zone of the device that dropped it
export const scheduleChangePayload = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("move"),
		scheduledSlotDate: changedScheduledSlotDatePayload,
		movedTo: changedMovedToPayload,
		scheduleVersion: scheduleVersionPayload,
	}),
	z.object({
		kind: z.literal("skip"),
		scheduledSlotDate: changedScheduledSlotDatePayload,
		scheduleVersion: scheduleVersionPayload,
	}),
	z.object({
		kind: z.literal("moveAll"),
		scheduledSlotDate: changedScheduledSlotDatePayload,
		movedTo: changedMovedToPayload,
		timeZone: timeZonePayload,
		scheduleVersion: scheduleVersionPayload,
	}),
])
export type ScheduleChangePayload = z.infer<typeof scheduleChangePayload>

// the request that undoes a Schedule Change, for Undo and "Put it back"
export const undoScheduleChangePayload = z.object({ scheduleVersion: scheduleVersionPayload })

// the request that saves the schedule card's fields, the Topic edit's own fields with the time zone, whether the
// schedule is paused, and the version the card read. The time zone is the Topic's, or the device's once a field changed
export const topicSchedulePayload = updateTopicPayload
	.pick({
		frequency: true,
		scheduledTime: true,
		scheduledDayOfWeek: true,
		scheduledFrequency: true,
		scheduledWeekOfMonth: true,
		isSchedulePaused: true,
	})
	.extend({
		scheduledTimeZone: timeZonePayload,
		scheduleVersion: scheduleVersionPayload,
	})
export type TopicSchedulePayload = z.infer<typeof topicSchedulePayload>

// why a Schedule Change is refused: a move the schedule rules refuse, a slot that is running, or a date that holds no
// upcoming slot of the Topic
export const scheduleChangeRefusalReasons = [...scheduleChangeRefusals, "running", "noScheduledSlot"] as const
export type ScheduleChangeRefusalReason = (typeof scheduleChangeRefusalReasons)[number]
export const scheduleChangeRefusedResponse = z.object({
	error: z.literal("refused"),
	reason: z.enum(scheduleChangeRefusalReasons),
})

// a Topic's estimate for the UTC month, for the user who pays for it: what it cost so far, its scheduled Scans or
// Inspections left, and the month's total
const scanCalendarTopicEstimate = z.object({
	topicId: z.string(),
	monthCostCents: z.number().int().nonnegative(),
	scheduledLeftCount: z.number().int().nonnegative(),
	monthEstimateCents: z.number().int().nonnegative(),
})
export type ScanCalendarTopicEstimate = z.infer<typeof scanCalendarTopicEstimate>

// the month's estimate on the Topics the user pays for: the cost so far, the forecast of what is still scheduled, their
// total, and one row for each Topic
const scanCalendarEstimate = z.object({
	monthCostCents: z.number().int().nonnegative(),
	forecastCents: z.number().int().nonnegative(),
	monthEstimateCents: z.number().int().nonnegative(),
	topics: z.array(scanCalendarTopicEstimate),
})
export type ScanCalendarEstimate = z.infer<typeof scanCalendarEstimate>

// a saved Schedule Change, which Undo names, the Topic's new schedule version, and its new estimate for its payer
export const scheduleChangeSavedResponse = z.object({
	scheduleChangeId: z.string(),
	scheduleVersion: scheduleVersionPayload,
	topicEstimate: scanCalendarTopicEstimate.nullable(),
})

// an undone Schedule Change or a saved schedule: the Topic's new schedule version and its new estimate for its payer
export const scheduleSavedResponse = z.object({
	scheduleVersion: scheduleVersionPayload,
	topicEstimate: scanCalendarTopicEstimate.nullable(),
})

// the kinds of entry on the calendar, which its filter names too
const scanCalendarEntryKinds = ["scan", "inspection"] as const
export type ScanCalendarEntryKind = (typeof scanCalendarEntryKinds)[number]

// Keep a calendar status check small even when the reader follows many Topics.
export const CALENDAR_STATUS_PAGE_SIZE = 100
const calendarStatusEntry = z.object({
	topicId: z
		.string()
		.min(1)
		.max(256)
		.refine((id) => !id.includes("\0")),
	kind: z.enum(scanCalendarEntryKinds),
})
export type CalendarStatusEntry = z.infer<typeof calendarStatusEntry>
export const calendarStatusRequest = z.object({
	entries: z.array(calendarStatusEntry).min(1).max(CALENDAR_STATUS_PAGE_SIZE),
})
export const calendarStatusResponse = z.object({ running: z.array(calendarStatusEntry).max(CALENDAR_STATUS_PAGE_SIZE) })

/**
 * Returns whether a Topic starts Inspections or Scans.
 */
export function toScanCalendarEntryKind(topic: TopicKindFields): ScanCalendarEntryKind {
	return isInspectionTopic(topic) ? "inspection" : "scan"
}

// an entry's state: a past Scan or Inspection that succeeded or failed, a running one, an upcoming Scheduled Slot, the
// retry that follows a failed scheduled Inspection, a skipped slot, and a slot of a paused schedule
const scanCalendarEntryStates = ["succeeded", "failed", "running", "scheduled", "retry", "skipped", "paused"] as const
export type ScanCalendarEntryState = (typeof scanCalendarEntryStates)[number]

// one Scan Calendar Entry: a Scan or Inspection by its id, or a Scheduled Slot by its Topic and date, at the instant it
// starts. A past Scan opens its note by its id. A moved or a skipped slot names its change, for Undo, "Put it back" and
// who made it
export const scanCalendarEntry = z.object({
	id: z.string(),
	topicId: z.string(),
	kind: z.enum(scanCalendarEntryKinds),
	state: z.enum(scanCalendarEntryStates),
	startsAt: z.iso.datetime(),
	scanId: z.string().nullable(),
	scheduledSlotDate: scheduledSlotDatePayload.nullable(),
	// a move or a skip and who made it. Released app versions read the author's username alone
	scheduleChange: z
		.object({
			id: z.string(),
			kind: z.enum(scheduledSlotChangeKinds),
			username: z.string().nullable(),
			author: profileIdentity.nullable(),
		})
		.nullable(),
})
export type ScanCalendarEntry = z.infer<typeof scanCalendarEntry>

// the longest range one calendar read covers: a month view with the weeks either side
const SCAN_CALENDAR_RANGE_MAX_MS = 62 * DAY_MS

// the most days one calendar read covers
export const SCAN_CALENDAR_RANGE_MAX_DAYS = SCAN_CALENDAR_RANGE_MAX_MS / DAY_MS

// the calendar read's range, at most 62 days within a year of now, and whether it lists the Topics the user follows
export const scanCalendarQuery = z
	.object({
		from: z.iso.datetime(),
		to: z.iso.datetime(),
		followed: z.enum(["true"]).optional(),
	})
	.refine(
		({ from, to }) => isScanCalendarRange(Date.parse(from), Date.parse(to)),
		`the range must end after it starts, cover at most ${SCAN_CALENDAR_RANGE_MAX_DAYS} days and fall within a year of today`,
	)
export type ScanCalendarQuery = z.infer<typeof scanCalendarQuery>

// Continue just the history without requesting schedule projections or costs again.
export const calendarTopicCursor = z
	.string()
	.max(512)
	.regex(/^(editable|followed):[^\0]+$/)
export const scanCalendarTopicsQuery = scanCalendarQuery.safeExtend({ topicCursor: calendarTopicCursor })
export const scanCalendarHistoryQuery = scanCalendarQuery.safeExtend({ cursor: z.string().min(1).max(1024) })
export const scanCalendarHistory = z.object({ entries: z.array(scanCalendarEntry), nextCursor: z.string().nullable() })

// whether a read's range ends after it starts, covers at most 62 days and falls within a year of now
export function isScanCalendarRange(fromMs: number, toMs: number, nowMs = Date.now()): boolean {
	const rangeMs = toMs - fromMs
	const isWithinWindow = isWithinScanCalendarWindow(fromMs, nowMs) && isWithinScanCalendarWindow(toMs, nowMs)
	return rangeMs > 0 && rangeMs <= SCAN_CALENDAR_RANGE_MAX_MS && isWithinWindow
}

// a Topic on the calendar: what its entries and its schedule card show, with its viewer and follower counts and the
// latest podcast episode the user may listen to, its schedule in its own time zone with the version a write names,
// whether the schedule is paused, whether the user may edit it, its next start, and the entry of its next Scheduled
// Slot, skipped or not, whatever range the read covers
const scanCalendarTopic = z.object({
	id: z.string(),
	name: z.string(),
	inspectionKind: z.enum(inspectionKinds).nullable(),
	packageSkill: packageSkill.nullable().optional(),
	topicKind: displayEnum(topicKinds).optional(),
	image: topicImageUrls.nullable(),
	viewerCount: z.number().int().nonnegative(),
	subscriberCount: z.number().int().nonnegative(),
	latestPodcastEpisode: podcastEpisodeSummary.nullable(),
	frequency: z.enum(frequencies),
	scheduledTime: z.string(),
	scheduledDayOfWeek: z.enum(daysOfWeek),
	scheduledWeekOfMonth: z.enum(weeksOfMonth),
	scheduledTimeZone: z.string(),
	// the Sunday of a week a biweekly Topic runs in, and null for any other
	scheduledWeekStart: z.iso.date().nullable(),
	// the frequency an inspection Topic runs at, and null for a scan Topic
	scheduledFrequency: z.enum(scheduledInspectionFrequencies).nullable(),
	// the frequency its slots follow, an inspection Topic's from its plan, and null for a Topic with no slots
	slotFrequency: z.enum(frequencies).nullable(),
	// whether an inspection Topic's owner's plan allows a weekly schedule, and a start on each push, which Enterprise
	// Scale with the GitHub App allows
	canScheduleWeekly: z.boolean(),
	canStartOnPush: z.boolean(),
	scheduleVersion: scheduleVersionPayload,
	isSchedulePaused: z.boolean(),
	canEdit: z.boolean(),
	nextStartsAt: z.iso.datetime().nullable(),
	nextEntry: scanCalendarEntry.nullable(),
})
export type ScanCalendarTopic = z.infer<typeof scanCalendarTopic>

// the calendar read: the range's entries, their Topics, the Scans and Inspections left this UTC month on the Topics the
// user may edit, and the month's estimate, null for a user who pays for no Topic
export const scanCalendarTopicPage = z.object({
	nextTopicCursor: calendarTopicCursor.nullable().optional(),
	entries: z.array(scanCalendarEntry),
	topics: z.array(scanCalendarTopic),
})
export type ScanCalendarTopicPage = z.infer<typeof scanCalendarTopicPage>
export const scanCalendarResponse = scanCalendarTopicPage.extend({
	nextCursor: z.string().nullable().optional(),
	scansLeftCount: z.number().int().nonnegative(),
	inspectionsLeftCount: z.number().int().nonnegative(),
	skillsLeftCount: z.number().int().nonnegative().optional(),
	remainingCountsByTopicKind: z.record(z.string(), z.number().int().nonnegative()).optional(),
	estimate: scanCalendarEstimate.nullable(),
})
export type ScanCalendarResponse = z.infer<typeof scanCalendarResponse>

/**
 * Returns how many Scans or Inspections are left this month on each kind of Topic. A response of the previous release
 * names no kinds and counts its Skills among the Scans.
 */
export function toRemainingCountsByTopicKind({
	scansLeftCount,
	inspectionsLeftCount,
	skillsLeftCount = 0,
	remainingCountsByTopicKind,
}: Pick<
	ScanCalendarResponse,
	"scansLeftCount" | "inspectionsLeftCount" | "skillsLeftCount" | "remainingCountsByTopicKind"
>): Record<string, number> {
	return (
		remainingCountsByTopicKind ?? {
			topic: Math.max(0, scansLeftCount - skillsLeftCount),
			inspection: inspectionsLeftCount,
			skill: skillsLeftCount,
		}
	)
}

// a past Scan's note as its calendar entry opens it: the recap, with the Scan's row in the Topic page's shape, which
// the scan note route returns beside the note
export const scanCalendarScanNote = scanNote.extend({ scan: topicScan })
export type ScanCalendarScanNote = z.infer<typeof scanCalendarScanNote>

// the user's private feed url, which a calendar app subscribes to
export const scanCalendarFeedResponse = z.object({ feedUrl: z.string() })
