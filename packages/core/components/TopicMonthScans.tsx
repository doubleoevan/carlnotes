import { fetchTopicMonthScans } from "@carlnotes/client/activityClient"
import type { ActivityScan, OwnerTopic } from "@carlnotes/contracts/activity"
import type { ReactNode } from "react"
import { SortedTablePage, type TablePageFailedElement } from "./SortedTablePage"

/**
 * Renders a topic's scans this month in the app's scans table, with the pages past the topic row's newest scans read
 * from the server and the footer's totals over all of them.
 */
export function TopicMonthScans({
	topic,
	LoadFailed,
	renderTable,
}: {
	topic: OwnerTopic
	LoadFailed: TablePageFailedElement
	renderTable: (scans: ActivityScan[]) => ReactNode
}) {
	const { monthScanCount, monthFoundCount = 0, monthKeptCount = 0, monthCostCents } = topic

	// the totals are part of the key, because a scan that finishes changes them and not the count of scans
	const queryKey = ["topic-month-scans", topic.id, monthScanCount, monthFoundCount, monthKeptCount, monthCostCents]
	return (
		<SortedTablePage
			loadedRows={topic.scans}
			rowCount={monthScanCount}
			queryKey={queryKey}
			fetchRows={(table, signal) => fetchTopicMonthScans({ topicId: topic.id, table, signal })}
			footerTotals={{
				scanTotals: { foundCount: monthFoundCount, keptCount: monthKeptCount, costCents: monthCostCents },
			}}
			LoadFailed={LoadFailed}
			failedMessage="Couldn't load these brews."
			renderTable={renderTable}
		/>
	)
}
