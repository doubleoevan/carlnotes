import type { SubscriptionRow } from "@carlnotes/contracts/activity"
import type { ReactNode } from "react"
import type { TableColumn } from "../components/DataTable"
import type { TablePage } from "../hooks/useTablePage"
import { toMonthYearLabel, toTopicOwnerName } from "./labels"

// subscription tables start with the newest followed topic and share every other sort
export const subscriptionSortValues = {
	name: (row: SubscriptionRow) => row.name,
	owner: toTopicOwnerName,
	subscribed: (row: SubscriptionRow) => row.subscribedAt,
	active: (row: SubscriptionRow) => (row.isActive ? 1 : 0),
	emails: (row: SubscriptionRow) => (row.isEmailEnabled ? 1 : 0),
}

/**
 * Builds Activity's shared subscription columns and totals.
 */
export function toTopicSubscriptionsTableColumns({
	table,
	subscriptions,
	renderText,
	renderName,
	renderOwner,
	renderActive,
	renderEmails,
	renderRemove,
}: {
	// the server's page of the table with the counts over every row, or null for a table that holds every row
	table: TablePage | null
	subscriptions: SubscriptionRow[]
	renderText: (text: string) => ReactNode
	renderName: (row: SubscriptionRow) => ReactNode
	renderOwner: (row: SubscriptionRow) => ReactNode
	renderActive: (row: SubscriptionRow) => ReactNode
	// the Emails column's switch, or undefined for a table without the column
	renderEmails?: (row: SubscriptionRow) => ReactNode
	renderRemove: (row: SubscriptionRow) => ReactNode
}): TableColumn<SubscriptionRow>[] {
	// count confirmed preferences across the complete set
	const rowCount = table?.pagination.rowCount ?? subscriptions.length
	const activeCount = table?.activeCount ?? subscriptions.filter((row) => row.isActive).length
	const emailCount = table?.emailOnCount ?? subscriptions.filter((row) => row.isEmailEnabled).length

	// the Emails column, only for a table that renders its switch
	const emailsColumns: TableColumn<SubscriptionRow>[] = renderEmails
		? [
				{
					key: "emails",
					label: "Emails",
					width: 112,
					tooltip: "Receive emails",
					render: renderEmails,
					footer: renderText(`${emailCount}/${rowCount} on`),
				},
			]
		: []
	return [
		{ key: "name", label: "Topic", width: 192, render: renderName, footer: renderText("Total") },
		{ key: "owner", label: "Owner", width: 176, render: renderOwner },
		{
			key: "subscribed",
			label: "Followed",
			width: 112,
			render: (row) => renderText(toMonthYearLabel(row.subscribedAt)),
		},
		{
			key: "active",
			label: "Active",
			width: 112,
			render: renderActive,
			footer: renderText(`${activeCount}/${rowCount} active`),
		},
		...emailsColumns,
		{ key: "remove", label: "", width: 56, isSortable: false, render: renderRemove },
	]
}
