// Read the range's past Scans and Inspections in a shared chronological order.
import type { ScanCalendarEntry } from "@carlnotes/contracts/scanCalendar"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { scans } from "@carlnotes/db/schema/scans"
import { and, gte, inArray, lt, type SQL, type SQLWrapper, sql } from "drizzle-orm"
import { z } from "zod"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toJsonCursor, toTimedRowCursorFilter } from "../cursors"

const HISTORY_PAGE_SIZE = 100
const historyCursor = timedRowCursor.extend({
	id: z
		.string()
		.min(1)
		.max(256)
		.refine((id) => !id.includes("\0")),
	kind: z.enum(["scan", "inspection"]),
})
export type HistoryCursor = z.infer<typeof historyCursor>

/** Reject a malformed continuation before reading the caller's calendar. */
export function parseHistoryCursor(value: string): HistoryCursor | null {
	return parseJsonCursor(historyCursor, value)
}

// Put Scans first at a shared timestamp, then continue by ID within each table.
function afterHistoryEntry(table: typeof scans | typeof inspections, cursor?: HistoryCursor): SQL | undefined {
	if (!cursor) {
		return undefined
	}
	const kind = table === scans ? "scan" : "inspection"
	// Continue inside one source with the same timestamp and ID tuple as its query.
	if (cursor.kind === kind) {
		return toTimedRowCursorFilter({
			timedRowCursor: cursor,
			timeColumn: table.startedAt,
			idColumn: table.id,
			direction: "after",
		})
	}

	// At the boundary all Scans precede any Inspection, even when two IDs match.
	return kind === "scan"
		? sql`${table.startedAt} > ${cursor.at}::timestamptz`
		: sql`${table.startedAt} >= ${cursor.at}::timestamptz`
}

/** Keep one extra row per source to decide whether another history page follows. */
export async function loadPastEntries(
	topicIds: string[] | SQLWrapper,
	from: Date,
	to: Date,
	cursor?: HistoryCursor,
): Promise<{ entries: ScanCalendarEntry[]; nextCursor: string | null }> {
	if (Array.isArray(topicIds) && topicIds.length === 0) {
		return { entries: [], nextCursor: null }
	}

	// Select the full timestamp as text for the cursor, independently of the Date shown in the app.
	const read = (table: typeof scans | typeof inspections) =>
		db
			.select({
				id: table.id,
				topicId: table.topicId,
				status: table.status,
				startedAt: table.startedAt,
				// Keep the precision PostgreSQL uses for ordering.
				at: toCursorTimestamp(table.startedAt),
			})
			.from(table)
			// Match only the caller’s visible Topics inside this range.
			.where(
				and(
					inArray(table.topicId, topicIds),
					gte(table.startedAt, from),
					lt(table.startedAt, to),
					afterHistoryEntry(table, cursor),
				),
			)
			// Keep ties in a repeatable order.
			.orderBy(table.startedAt, table.id)
			.limit(HISTORY_PAGE_SIZE + 1)

	// Keep each query's ID order for equal timestamps and use the same source order as the cursor.
	const [scanRows, inspectionRows] = await Promise.all([read(scans), read(inspections)])
	const rows = [
		...scanRows.map((row) => ({ ...row, kind: "scan" as const })),
		...inspectionRows.map((row) => ({ ...row, kind: "inspection" as const })),
	].sort((left, right) => left.at.localeCompare(right.at))
	const page = rows.slice(0, HISTORY_PAGE_SIZE)
	const last = page.at(-1)

	// A past Scan opens its note by ID. An Inspection has no Scan note.
	const entries = page.flatMap(({ id, topicId, status, startedAt, kind }): ScanCalendarEntry[] =>
		topicId
			? [
					{
						id,
						topicId,
						// Identify the source and link only Scans to notes.
						kind,
						state: status,
						startsAt: startedAt.toISOString(),
						scanId: kind === "scan" ? id : null,
						scheduledSlotDate: null,
						scheduleChange: null,
					},
				]
			: [],
	)
	const nextCursor =
		rows.length > HISTORY_PAGE_SIZE && last ? toJsonCursor({ id: last.id, at: last.at, kind: last.kind }) : null
	return { entries, nextCursor }
}
