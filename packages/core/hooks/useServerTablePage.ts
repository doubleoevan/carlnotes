import { TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import { TABLE_PAGE_SIZE } from "@carlnotes/contracts/pagination"
import { useState } from "react"
import type { TableColumn } from "../components/DataTable"
import { type RowSortOptions, useRowSort } from "./useRowSort"
import { type ServerCardPages, useServerPagedCards } from "./useServerPagedCards"
import type { TablePage } from "./useTablePage"

// the server's pages of a table's rows, the rows the page read holds, the table's columns, and how the rows sort
type ServerTablePageOptions<Row> = {
	tablePages: ServerCardPages<Row>
	columns: TableColumn<Row>[]
} & RowSortOptions<Row>

/**
 * Pages through a table the server pages, a server page of fifty rows at a time, shown at the page size the reader
 * picks, with the page's rows sorted by the column the reader picks. A table with rows on other server pages shows no
 * footer totals. While the page on screen is the first of the page read's rows, the page read's later rows come with
 * it, which a browser without JavaScript shows.
 */
export function useServerTablePage<Row>({
	tablePages,
	rows,
	columns,
	valueByKey,
	initialSort,
}: ServerTablePageOptions<Row>): {
	pageRows: Row[]
	noScriptRows: Row[]
	columns: TableColumn<Row>[]
	tablePage: TablePage
} {
	// the page size the reader picks, and the page on screen of the server's pages
	const [pageSize, setPageSize] = useState(TABLE_PAGE_SIZE)
	const { pageRows, pagination, loadedShownPage } = useServerPagedCards({
		...tablePages,
		pageSize,
		fetchedPageSize: TOPIC_TABLE_PAGE_SIZE,
	})

	// ponytail: sorts the rows of the page on screen alone. a server sort if a table often outgrows one server page
	const rowSort = useRowSort({ rows: pageRows, valueByKey, initialSort })

	// ponytail: the footer totals add up the loaded rows, so a table with rows on other server pages shows none. server
	// totals if a table often outgrows one server page
	const isEveryRowLoaded = tablePages.loadedPage.totalCount <= rows.length

	// the page read's rows after the page on screen, while the page on screen is the first of them
	return {
		pageRows: rowSort.sortedRows,
		noScriptRows: pagination.page === loadedShownPage ? tablePages.loadedPage.rows.slice(pageSize) : [],
		columns: isEveryRowLoaded ? columns : columns.map(({ footer: _footer, ...column }) => column),
		tablePage: {
			pagination: {
				page: pagination.page,
				pageCount: pagination.pageCount,
				pageSize,
				rowCount: tablePages.loadedPage.totalCount,
				setPage: pagination.setPage,
				// a new page size starts at the first page
				setPageSize: (nextPageSize) => {
					setPageSize(nextPageSize)
					pagination.setPage(0)
				},
			},
			sort: { sortKey: rowSort.sortKey, isDescending: rowSort.isDescending, toggleSort: rowSort.toggleSort },
		},
	}
}
