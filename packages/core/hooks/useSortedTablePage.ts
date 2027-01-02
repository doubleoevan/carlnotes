// a table whose payload holds its first rows, with the pages and orders past them read from the server
import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { type TablePage, useTablePage } from "./useTablePage"

// Describe the loaded rows, their initial sort and how the table reads another page.
export type SortedTablePageOptions<Row> = {
	loadedRows: Row[]
	rowCount: number
	queryKey: readonly unknown[]
	initialSortKey?: string
	isInitialSortAscending?: boolean
	isLoadedInInitialOrder?: boolean
	fetchRows: (table: TableQuery, signal: AbortSignal) => Promise<Row[]>
}

// the rows the table shows, the page and sort controls the server's pages need, or null for a table that holds every
// row and pages by itself, and the retry of a failed read
export type SortedTablePageRead<Row> = { rows: Row[]; controls: TablePage | null; retry?: () => void }

/**
 * Pages and sorts a table on the server once it has more rows than its payload holds, over every row. The pages of the
 * loaded rows in their own order need no read, and the last page stays on screen while the next one loads or fails.
 */
export function useSortedTablePage<Row>({
	loadedRows,
	rowCount,
	queryKey,
	initialSortKey,
	isInitialSortAscending,
	isLoadedInInitialOrder = true,
	fetchRows,
}: SortedTablePageOptions<Row>): SortedTablePageRead<Row> {
	// the page asked for, moved back to the last page if a deletion shortened the table
	const table = useTablePage(undefined, toInitialOrder(initialSortKey, isInitialSortAscending))
	const { pageSize = loadedRows.length, sortKey, descending } = table.query
	const pageIndex = toShownPageIndex({ page: table.query.page ?? 0, totalCount: rowCount, pageSize })
	const tableQuery = { page: pageIndex, pageSize, sortKey, descending }

	// the loaded rows' own slice, if the page is one of theirs in the order they came in
	const isServerPaged = rowCount > loadedRows.length
	const isInLoadedOrder =
		isLoadedInInitialOrder &&
		sortKey === initialSortKey &&
		Boolean(descending) === Boolean(initialSortKey && !isInitialSortAscending)
	// Use loaded rows only for complete pages in the requested order.
	const pageEndIndex = Math.min((pageIndex + 1) * pageSize, rowCount)
	const loadedPageRows =
		isInLoadedOrder && pageEndIndex <= loadedRows.length
			? loadedRows.slice(pageIndex * pageSize, pageEndIndex)
			: undefined

	// every other page comes from the server
	const rowsQuery = useQuery({
		queryKey: [...queryKey, tableQuery],
		queryFn: ({ signal }) => fetchRows(tableQuery, signal),
		enabled: isServerPaged && !loadedPageRows,
		gcTime: 0,
	})
	const pageRows = loadedPageRows ?? rowsQuery.data

	// keep the last page shown, with its page number and sort, for the next one's load or failure
	const [shownPage, setShownPage] = useState({ rows: loadedRows.slice(0, pageSize), tableQuery: table.query })
	const isPageChanged = JSON.stringify(shownPage.tableQuery) !== JSON.stringify(tableQuery)
	if (isServerPaged && pageRows && (isPageChanged || !hasSameRows(shownPage.rows, pageRows))) {
		setShownPage({ rows: pageRows, tableQuery })
	}

	// a table that holds every row sorts and pages by itself
	if (!isServerPaged) {
		return { rows: loadedRows, controls: null }
	}
	return {
		rows: pageRows ?? shownPage.rows,
		controls: table.controls(rowCount, pageRows ? undefined : shownPage.tableQuery),
		retry: rowsQuery.isError ? () => void rowsQuery.refetch() : undefined,
	}
}

// a table starts newest first unless its first column is alphabetical
function toInitialOrder(key?: string, isAscending?: boolean): string | { ascending: string } | undefined {
	return key && isAscending ? { ascending: key } : key
}

// whether two pages hold the same row objects in the same order
function hasSameRows<Row>(firstRows: Row[], secondRows: Row[]): boolean {
	return firstRows.length === secondRows.length && firstRows.every((row, i) => row === secondRows[i])
}
