import { type SortValue, toSortedRows } from "@carlnotes/contracts/pagination"

export { type SortValue, toSortedRows } from "@carlnotes/contracts/pagination"

import { useState } from "react"

// the sort state a SortableHeader needs from the hook
export type RowSort = {
	sortKey: string | null
	isDescending: boolean
	toggleSort: (key: string) => void
}

// tables share their rows, column values, and optional starting order
export type RowSortOptions<Row> = {
	rows: Row[]
	valueByKey: Record<string, (row: Row) => SortValue>
	initialSort?: { key: string; isDescending?: boolean }
}

/**
 * Sorts loaded rows and returns the selected column and direction.
 */
export function useRowSort<Row>({
	rows,
	valueByKey,
	initialSort,
}: RowSortOptions<Row>): RowSort & { sortedRows: Row[] } {
	// retain the selected column and direction
	const [sortKey, setSortKey] = useState<string | null>(initialSort?.key ?? null)
	const [isDescending, setIsDescending] = useState(initialSort?.isDescending ?? false)

	// start a new column ascending or reverse the selected column
	function toggleSort(key: string): void {
		setIsDescending(key === sortKey ? !isDescending : false)
		setSortKey(key)
	}

	// an unsorted table keeps the server's order
	const valueOfRow = sortKey ? valueByKey[sortKey] : null
	const sortedRows = valueOfRow ? toSortedRows({ rows, valueOfRow, isDescending }) : rows
	return { sortedRows, sortKey, isDescending, toggleSort }
}
