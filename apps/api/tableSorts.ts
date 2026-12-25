// the page window, the sort expressions and the sort lookup that the server-sorted tables share
import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import { DEFAULT_PAGE_SIZE, type TableQuery } from "@carlnotes/contracts/pagination"
import { asc, desc, type SQL, type SQLWrapper, sql } from "drizzle-orm"

// the page a table asks for, and how many rows the table has if the read counted them
type ToPageWindowOptions = Pick<TableQuery, "page" | "pageSize"> & { rowCount?: number }

/**
 * Returns the page's size and first row. A page past the last one of a counted table reads the last page.
 */
export function toPageWindow({ page = 0, pageSize = DEFAULT_PAGE_SIZE, rowCount }: ToPageWindowOptions): {
	pageSize: number
	offset: number
} {
	const pageIndex = rowCount === undefined ? page : toShownPageIndex({ page, totalCount: rowCount, pageSize })
	return { pageSize, offset: pageIndex * pageSize }
}

/**
 * Returns the rows in the order of the ids given, without an id whose row is gone.
 */
export function toRowsInOrder<Row>(rows: Row[], ids: string[], idOfRow: (row: Row) => string): Row[] {
	const rowById = new Map(rows.map((row) => [idOfRow(row), row]))
	return ids.flatMap((id) => rowById.get(id) ?? [])
}

/**
 * Returns the order that a table's sort asks for, with an empty cell last in both directions, or none for a column the
 * table does not sort by.
 */
export function toSortOrder(
	{ sortKey, descending }: Pick<TableQuery, "sortKey" | "descending">,
	sortColumns: Record<string, SQL>,
): SQL[] {
	const sortColumn = sortKey && Object.hasOwn(sortColumns, sortKey) ? sortColumns[sortKey] : undefined
	return sortColumn ? [sql`${descending ? desc(sortColumn) : asc(sortColumn)} nulls last`] : []
}

/**
 * Returns the expression that orders a name column as the app's own tables do: in the root ICU collation, ignoring
 * case. Names that differ only by accent sort by accent.
 */
export function toNameSortColumn(nameColumn: SQL): SQL {
	return sql`lower(${nameColumn} collate "und-x-icu")`
}

/**
 * Returns a time to the millisecond, which is as precise as a table's own cells.
 */
export function toMillisecondSortColumn(timeColumn: SQLWrapper): SQL {
	return sql`date_trunc('milliseconds', ${timeColumn})`
}
