// the opaque cursor a paged read returns and a later page passes back, as base64url json a caller never reads

import { type Column, type SQL, sql } from "drizzle-orm"
import { z } from "zod"

// timestamps in a page boundary keep every microsecond from Postgres. Postgres has no year zero, so a cursor in it is not
// one a page returned
export const timedRowCursor = z.object({
	at: z.iso.datetime({ precision: 6 }).refine((at) => !at.startsWith("0000-")),
	id: z
		.string()
		.min(1)
		.max(512)
		.refine((id) => !id.includes("\0")),
})

// a page boundary's time and row id, as a page read returns it in its cursor
type TimedRowCursor = z.infer<typeof timedRowCursor>

// the cursor a page reads from, null for the first page, the time and id columns the page is ordered by, and whether
// the page holds the rows before the cursor or after it
type TimedRowCursorFilterOptions = {
	timedRowCursor: TimedRowCursor | null
	timeColumn: Column
	idColumn: Column | SQL.Aliased
	direction: "before" | "after"
}

/**
 * Returns the filter of the rows before or after a cursor in the time then id order, or undefined for the first page.
 */
export function toTimedRowCursorFilter({
	timedRowCursor,
	timeColumn,
	idColumn,
	direction,
}: TimedRowCursorFilterOptions): SQL | undefined {
	if (!timedRowCursor) {
		return undefined
	}
	const comparison = sql.raw(direction === "before" ? "<" : ">")
	return sql`(${timeColumn},${idColumn}) ${comparison} (${timedRowCursor.at}::timestamptz,${timedRowCursor.id})`
}

// the rows a page read returned, one past the page if more remain, and how many rows a page holds
type TimedRowPageOptions<Row extends TimedRowCursor> = { pageRowsPlusOne: Row[]; pageSize: number }

/**
 * Returns a page's rows without the row read past it, and the cursor at the page's last row if more rows remain.
 */
export function toTimedRowPage<Row extends TimedRowCursor>({
	pageRowsPlusOne,
	pageSize,
}: TimedRowPageOptions<Row>): { pageRows: Row[]; nextCursor: string | null } {
	// the page, and no cursor if no row was read past it
	const pageRows = pageRowsPlusOne.slice(0, pageSize)
	const lastPageRow = pageRows.at(-1)
	if (pageRowsPlusOne.length <= pageSize || !lastPageRow) {
		return { pageRows, nextCursor: null }
	}
	return { pageRows, nextCursor: toJsonCursor({ at: lastPageRow.at, id: lastPageRow.id }) }
}

/** Formats a database timestamp for a stable page boundary. */
export function toCursorTimestamp(column: Column): SQL<string> {
	return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

/**
 * Returns a cursor's value as the opaque text a page returns.
 */
export function toJsonCursor(cursorValue: unknown): string {
	return Buffer.from(JSON.stringify(cursorValue)).toString("base64url")
}

/**
 * Returns the value a cursor's text holds, or null if the text is not a cursor the schema reads.
 */
export function parseJsonCursor<CursorSchema extends z.ZodType>(
	cursorSchema: CursorSchema,
	cursorText: string,
): z.infer<CursorSchema> | null {
	try {
		const parsedCursor = cursorSchema.safeParse(JSON.parse(Buffer.from(cursorText, "base64url").toString()))
		return parsedCursor.success ? parsedCursor.data : null
	} catch {
		return null
	}
}
