import { type OwnerTopic, type OwnerTopicTotals, toOwnerTopicFrequency } from "@carlnotes/contracts/activity"
import { type Frequency, frequencies, isDailyFrequency } from "@carlnotes/contracts/enums"
import { toFrequencyLabel } from "@carlnotes/contracts/scheduleLabels"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ReactNode } from "react"
import type { TableColumn } from "../components/DataTable"
import { toCentsLabel, toMonthYearLabel, toTopicOwnerName } from "./labels"
import { TOPIC_OWNER_TOOLTIP } from "./topicsTableColumns"

// the owner table sorts identically on Profile and in the web admin console
export const ownerTopicSortValues = {
	name: (topic: OwnerTopic) => topic.name,
	owner: toTopicOwnerName,
	scans: (topic: OwnerTopic) => topic.monthScanCount,
	subscribers: (topic: OwnerTopic) => topic.subscriberCount,
	created: (topic: OwnerTopic) => topic.createdAt,
	updated: (topic: OwnerTopic) => topic.updatedAt,
	visibility: (topic: OwnerTopic) => topic.visibility,
	// push is not in the list, so its -1 sorts it before daily
	schedule: (topic: OwnerTopic) => frequencies.indexOf(toOwnerTopicFrequency(topic) as Frequency),
	emailed: (topic: OwnerTopic) => topic.monthEmailCount,
	cost: (topic: OwnerTopic) => topic.monthCostCents,
	emails: (topic: OwnerTopic) => (topic.isEmailEnabled ? 1 : 0),
}

/**
 * Supplies owner table columns and totals to both apps while each platform renders its controls. The Owner column
 * shows only if a renderer is given.
 */
export function toOwnerTopicsTableColumns({
	topics,
	totals,
	renderText,
	renderName,
	renderOwner,
	renderSubscribers,
	renderVisibility,
	renderEmail,
	renderCost,
}: {
	topics: OwnerTopic[]
	totals?: OwnerTopicTotals
	// the cell renderers each app supplies with its own elements
	renderText: (text: string) => ReactNode
	renderName: (topic: OwnerTopic) => ReactNode
	// the Owner column's link, or undefined for a table without the column
	renderOwner?: (topic: OwnerTopic) => ReactNode
	renderSubscribers: (topic: OwnerTopic) => ReactNode
	renderVisibility: (topic: OwnerTopic) => ReactNode
	renderEmail: (topic: OwnerTopic) => ReactNode
	renderCost: (topic: OwnerTopic) => ReactNode
}): TableColumn<OwnerTopic>[] {
	// summarize the complete set, including topics on other pages
	const totalScans = totals?.scanCount ?? topics.reduce((total, topic) => total + topic.monthScanCount, 0)
	const totalSubscribers = totals?.subscriberCount ?? topics.reduce((total, topic) => total + topic.subscriberCount, 0)
	const totalEmails = totals?.emailCount ?? topics.reduce((total, topic) => total + topic.monthEmailCount, 0)
	const totalCost = totals?.costCents ?? topics.reduce((total, topic) => total + topic.monthCostCents, 0)
	return [
		{ key: "name", label: "Topic", width: 192, render: renderName, footer: renderText("Total") },
		...(renderOwner
			? [{ key: "owner", label: "Owner", width: 176, tooltip: TOPIC_OWNER_TOOLTIP, render: renderOwner }]
			: []),
		{
			key: "scans",
			label: "Brews",
			width: 96,
			tooltip: "Brews this month",
			render: (topic) => renderText(String(topic.monthScanCount)),
			footer: renderText(toCountLabel(totalScans, "brew")),
		},
		{
			key: "subscribers",
			label: "Followers",
			width: 112,
			tooltip: "Active followers, not counting you",
			render: renderSubscribers,
			footer: renderText(toCountLabel(totalSubscribers, "follower")),
		},
		{ key: "created", label: "Created", width: 112, render: (topic) => renderText(toMonthYearLabel(topic.createdAt)) },
		{ key: "updated", label: "Updated", width: 112, render: (topic) => renderText(toMonthYearLabel(topic.updatedAt)) },
		{
			key: "visibility",
			label: "Visibility",
			width: 112,
			tooltip: "Who may see this topic",
			render: renderVisibility,
			footer: renderText(
				`${totals?.publicCount ?? topics.filter((topic) => topic.visibility === "public").length}/${totals?.rowCount ?? topics.length} public`,
			),
		},
		{
			key: "schedule",
			label: "Schedule",
			width: 112,
			tooltip: "How often Carl brews",
			render: (topic) => renderText(toFrequencyLabel(toOwnerTopicFrequency(topic))),
			footer: renderText(
				`${totals?.dailyCount ?? topics.filter((topic) => isDailyFrequency(toOwnerTopicFrequency(topic))).length} daily`,
			),
		},
		{
			key: "emails",
			label: "Emails",
			width: 96,
			tooltip: "Receive emails",
			render: renderEmail,
			footer: renderText(
				`${totals?.emailOnCount ?? topics.filter((topic) => topic.isEmailEnabled).length}/${totals?.rowCount ?? topics.length} on`,
			),
		},
		{
			key: "emailed",
			label: "Emailed",
			width: 112,
			tooltip: "Emails the owner received this month",
			render: (topic) => renderText(String(topic.monthEmailCount)),
			footer: renderText(`${totalEmails} sent`),
		},
		{
			key: "cost",
			label: "Cost",
			width: 112,
			tooltip: "Cost this month",
			render: renderCost,
			footer: renderText(toCentsLabel(totalCost)),
		},
	]
}
