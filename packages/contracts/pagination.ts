import { z } from "zod"
// the page sizes that every paged table and the search offer

// the page-size choices, and the size the search starts at unless it asks for another
export const PAGE_SIZES = [5, 10, 25, 50] as const

export const DEFAULT_PAGE_SIZE = 10

// the size a table starts at
export const TABLE_PAGE_SIZE = 5

// Requests use the same sizes as the table controls.
export const tableQuery = z.object({
	page: z.coerce.number().int().min(0).optional(),
	pageSize: z.coerce
		.number()
		.refine((size) => PAGE_SIZES.some((value) => value === size))
		.optional(),
	sortKey: z.string().optional(),
	descending: z.literal("1").optional(),
})
export type TableQuery = z.infer<typeof tableQuery>

/** Encodes the selected order and page for an API read. */
export function toTableQuery(query: TableQuery) {
	return {
		page: String(query.page ?? 0),
		pageSize: String(query.pageSize ?? TABLE_PAGE_SIZE),
		sortKey: query.sortKey,
		descending: query.descending,
	}
}

// a table column's sort value. numbers compare numerically, strings case-insensitively, and null sorts last
export type SortValue = string | number | null

/**
 * Returns a copy of the rows ordered by one column's value, nulls last in either direction.
 */
export function toSortedRows<Row>({
	rows,
	valueOfRow,
	isDescending,
}: {
	rows: Row[]
	valueOfRow: (row: Row) => SortValue
	isDescending: boolean
}): Row[] {
	return [...rows].sort((first, second) => {
		// read the two column values
		const left = valueOfRow(first)
		const right = valueOfRow(second)
		// a null on either side keeps its fixed last place regardless of direction
		if (left === null || right === null) {
			return compareValues(left, right)
		}
		return isDescending ? compareValues(right, left) : compareValues(left, right)
	})
}

// order two sort values ascending, nulls after every real value
function compareValues(first: SortValue, second: SortValue): number {
	// a null cell sorts below any value
	if (first === null) {
		return second === null ? 0 : 1
	}
	if (second === null) {
		return -1
	}
	// numeric columns compare as numbers, everything else as case-insensitive text
	if (typeof first === "number" && typeof second === "number") {
		return first - second
	}
	return String(first).localeCompare(String(second), undefined, { sensitivity: "base" })
}
