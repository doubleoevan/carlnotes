import type { ComponentType, ReactNode } from "react"
import { type SortedTablePageOptions, useSortedTablePage } from "../hooks/useSortedTablePage"
import { type TablePage, TablePageContext } from "../hooks/useTablePage"

// a table's failed page, over the last page that loaded
export type TablePageFailedElement = ComponentType<{ message: string; retryLabel: string; onRetry: () => void }>

/**
 * Renders a table over its payload's first rows and the server's later pages, with its footer's totals over every row.
 * A table that holds every row pages and sorts them by itself.
 */
export function SortedTablePage<Row>({
	footerTotals,
	failedMessage,
	LoadFailed,
	renderTable,
	...tableOptions
}: SortedTablePageOptions<Row> & {
	footerTotals?: Pick<TablePage, "activeCount" | "emailOnCount" | "acceptedCount" | "scanTotals">
	failedMessage: string
	LoadFailed: TablePageFailedElement
	renderTable: (rows: Row[]) => ReactNode
}) {
	const { rows, controls, retry } = useSortedTablePage(tableOptions)
	return (
		<TablePageContext.Provider value={controls && { ...controls, ...footerTotals }}>
			{retry && <LoadFailed message={failedMessage} retryLabel="Retry loading the table" onRetry={retry} />}
			{renderTable(rows)}
		</TablePageContext.Provider>
	)
}
