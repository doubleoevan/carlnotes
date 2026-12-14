import type { ReactNode } from "react"
import type { RowSortOptions } from "../hooks/useRowSort"
import type { ServerCardPages } from "../hooks/useServerPagedCards"
import { useServerTablePage } from "../hooks/useServerTablePage"
import { TablePageContext } from "../hooks/useTablePage"
import type { TableColumn } from "./DataTable"

// the server's pages of a table's rows, or undefined for a table that holds every row, the rows the page read holds,
// the table's columns, how the rows sort, and the table drawn from the rows and columns it shows, with the rows that
// only a browser without JavaScript shows
type ServerPagedTableProps<Row> = {
	tablePages: ServerCardPages<Row> | undefined
	columns: TableColumn<Row>[]
	renderTable: (pageRows: Row[], columns: TableColumn<Row>[], noScriptRows: Row[]) => ReactNode
} & RowSortOptions<Row>

/**
 * Renders a table the server pages with the rows of the page on screen, which the table pages through by the server's
 * pages. A table that holds every row renders all of them, and pages and sorts them by itself.
 */
export function ServerPagedTable<Row>({ tablePages, ...tableProps }: ServerPagedTableProps<Row>) {
	return tablePages ? (
		<TablePageOfServer tablePages={tablePages} {...tableProps} />
	) : (
		tableProps.renderTable(tableProps.rows, tableProps.columns, [])
	)
}

// a table the server pages, with its page and sort given to the table through the table page context
function TablePageOfServer<Row>({
	tablePages,
	rows,
	columns,
	valueByKey,
	initialSort,
	renderTable,
}: ServerPagedTableProps<Row> & { tablePages: ServerCardPages<Row> }) {
	const serverTablePage = useServerTablePage({ tablePages, rows, columns, valueByKey, initialSort })
	return (
		<TablePageContext.Provider value={serverTablePage.tablePage}>
			{renderTable(serverTablePage.pageRows, serverTablePage.columns, serverTablePage.noScriptRows)}
		</TablePageContext.Provider>
	)
}
