import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import { TABLE_PAGE_SIZE, type TableQuery } from "@carlnotes/contracts/pagination"
import { createContext, useState } from "react"
import type { PaginationState } from "./usePagination"
import type { RowSort } from "./useRowSort"

export type TablePage = {
	pagination: PaginationState
	sort: RowSort
	visibilityCounts?: Record<"private" | "public" | "team", number>
	acceptedCount?: number
	// the counts over every row that the subscriptions table's footer shows
	activeCount?: number
	emailOnCount?: number
	// the totals over every row that the scans table's footer shows
	scanTotals?: { foundCount: number; keptCount: number; costCents: number }
}
export const TablePageContext = createContext<TablePage | null>(null)

/**
 * Keeps sorting and pagination together and starts each new order on its first page.
 */
export function useTablePage(size: number = TABLE_PAGE_SIZE, initialSort?: string | { ascending: string }) {
	const [query, setQuery] = useState<TableQuery>({
		page: 0,
		pageSize: size,
		sortKey: typeof initialSort === "object" ? initialSort.ascending : initialSort,
		descending: typeof initialSort === "string" ? "1" : undefined,
	})
	function controls(rowCount: number, displayedQuery = query): TablePage {
		// after a failed read, navigate from the last page the table actually displayed
		const { page: pageIndex = 0, pageSize = size, sortKey, descending } = displayedQuery
		const toNavigationQuery = (previousQuery: TableQuery) => (displayedQuery === query ? previousQuery : displayedQuery)
		const pageCount = Math.max(1, Math.ceil(rowCount / pageSize))
		return {
			pagination: {
				page: toShownPageIndex({ page: pageIndex, totalCount: rowCount, pageSize }),
				pageCount,
				pageSize,
				rowCount,
				setPage: (pageIndex) => setQuery((previousQuery) => ({ ...toNavigationQuery(previousQuery), page: pageIndex })),
				setPageSize: (pageSize) =>
					setQuery((previousQuery) => ({
						...toNavigationQuery(previousQuery),
						pageSize,
						page: toShownPageIndex({
							page: toNavigationQuery(previousQuery).page ?? 0,
							totalCount: rowCount,
							pageSize,
						}),
					})),
			},
			sort: {
				sortKey: sortKey ?? null,
				isDescending: !!descending,
				toggleSort: (key) =>
					setQuery((previousQuery) => ({
						...toNavigationQuery(previousQuery),
						page: 0,
						sortKey: key,
						descending:
							toNavigationQuery(previousQuery).sortKey === key && !toNavigationQuery(previousQuery).descending
								? "1"
								: undefined,
					})),
			},
		}
	}
	return { query, controls, setQuery }
}
