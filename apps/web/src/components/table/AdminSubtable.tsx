import type { TableQuery } from "@carlnotes/contracts/pagination"
import { useSortedTablePage } from "@carlnotes/core/hooks/useSortedTablePage"
import { TablePageContext } from "@carlnotes/core/hooks/useTablePage"
import { useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect } from "react"
import { useIsVisible } from "@/hooks/useIsVisible"
import { TablePageFailedNotice } from "./TablePageFailedNotice"

type AdminSubtableProps<Row> = {
	initialSortKey?: string
	queryKey: readonly string[]
	rows: Row[]
	totalCount: number
	nextCursor: string | null
	fetchPage: (options: {
		cursor?: string
		table?: TableQuery
		signal: AbortSignal
	}) => Promise<{ rows: Row[]; nextCursor: string | null }>
	renderTable: (rows: Row[]) => ReactNode
}

/**
 * Keeps the current rows visible during page changes and retries, reading ahead at the end of the loaded rows.
 */
export function AdminSubtable<Row>({
	queryKey,
	initialSortKey,
	rows,
	totalCount,
	nextCursor,
	fetchPage,
	renderTable,
}: AdminSubtableProps<Row>) {
	const queryClient = useQueryClient()
	const { ref, isVisible } = useIsVisible<HTMLDivElement>()
	const {
		rows: shownRows,
		controls,
		retry,
	} = useSortedTablePage({
		loadedRows: rows,
		initialSortKey,
		isInitialSortAscending: true,
		rowCount: totalCount,
		queryKey,
		fetchRows: async (table, signal) => {
			// take a slice of the next cursor page or jump directly to a new sort or position
			const pageSize = table.pageSize ?? rows.length
			const nextPageOffset = (table.page ?? 0) * pageSize - rows.length
			if (
				table.sortKey === initialSortKey &&
				!table.descending &&
				nextCursor &&
				nextPageOffset >= 0 &&
				nextPageOffset + pageSize <= rows.length
			) {
				const page = await queryClient.fetchQuery({
					queryKey: [...queryKey, nextCursor],
					queryFn: ({ signal }) => fetchPage({ cursor: nextCursor, signal }),
					staleTime: 60000,
				})
				return page.rows.slice(nextPageOffset, nextPageOffset + pageSize)
			}
			return (await fetchPage({ table, signal })).rows
		},
	})

	// wait until the reader reaches the last visible slice before reading ahead
	const pagination = controls?.pagination
	const isAtEnd =
		pagination &&
		(pagination.page + 1) * pagination.pageSize >= rows.length &&
		controls?.sort.sortKey === (initialSortKey ?? null) &&
		!controls?.sort.isDescending
	useEffect(() => {
		if (isVisible && isAtEnd && nextCursor) {
			void queryClient.prefetchQuery({
				queryKey: [...queryKey, nextCursor],
				queryFn: ({ signal }) => fetchPage({ cursor: nextCursor, signal }),
				staleTime: 60000,
			})
		}
	}, [isVisible, isAtEnd, nextCursor, queryClient, queryKey, fetchPage])
	return (
		<TablePageContext.Provider value={controls}>
			{retry && (
				<TablePageFailedNotice
					message="Couldn't load this page."
					retryLabel="Retry loading the table"
					onRetry={retry}
				/>
			)}
			{renderTable(shownRows)}
			<div ref={ref} />
		</TablePageContext.Provider>
	)
}
