import { fetchAdminTopicSubscribers } from "@carlnotes/client/billingClient"
import { TABLE_PAGE_SIZE } from "@carlnotes/contracts/pagination"
import { toCountLabel } from "@carlnotes/contracts/text"
import { useRowSort } from "@carlnotes/core/hooks/useRowSort"
import { toDateLabel } from "@carlnotes/core/lib/labels"
import { cn } from "@carlnotes/nightshift/classNames"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { SUBTABLE_CARD_CLASS, TABLE_CLASS, TABLE_HEAD_CLASS, TABLE_SCROLL_CLASS } from "@/lib/tableClasses"
import { SortableHeader } from "./SortableHeader"
import { TableCard } from "./TableCard"
import { TablePagination } from "./TablePagination"
import { UserEmailLink, UserNameLink, UserPlanLink } from "./UserLinks"

/**
 * A topic's followers for the admin console, sorted and paged on the server, with the totals across every page.
 */
export function TopicSubscribersTable({ topicId }: { topicId: string }) {
	const [page, setPage] = useState(0)
	const [pageSize, setPageSize] = useState(TABLE_PAGE_SIZE)
	const rowSort = useRowSort({ rows: [], valueByKey: {} })
	const sort = {
		...rowSort,
		toggleSort: (key: string): void => {
			rowSort.toggleSort(key)
			setPage(0)
		},
	}
	// the page on view, and the default order's first page, which holds the totals and is the page on view when the
	// table opens, so the totals are read once
	const query = {
		page: String(page),
		pageSize: String(pageSize),
		sortKey: sort.sortKey ?? undefined,
		descending: sort.isDescending ? ("1" as const) : undefined,
	}
	const totalsQuery = { page: "0", pageSize: String(TABLE_PAGE_SIZE) }
	const totalsPage = useQuery({
		queryKey: ["admin-topic-subscribers", topicId, totalsQuery],
		queryFn: () => fetchAdminTopicSubscribers(topicId, totalsQuery),
		staleTime: Number.POSITIVE_INFINITY,
	})
	const { data, isError } = useQuery({
		queryKey: ["admin-topic-subscribers", topicId, query],
		queryFn: () => fetchAdminTopicSubscribers(topicId, query),
		staleTime: Number.POSITIVE_INFINITY,
	})
	const subscriberTotals = totalsPage.data?.totals
	if (!data || !subscriberTotals) {
		return isError || totalsPage.isError ? (
			<p className="text-muted-foreground py-2 text-sm">Couldn't load followers.</p>
		) : (
			<CoffeeLoading className="min-h-0 justify-start py-2 text-sm" />
		)
	}

	// A subscriber can leave while the last page is loading. Refresh the totals and go back to the first page.
	if (page > 0 && !data.subscribers.length) {
		void totalsPage.refetch()
		setPage(0)
		return null
	}

	// Keep the footer and page controls tied to the whole topic.
	const { rowCount, emailOnCount, totalEmailCount } = subscriberTotals
	const pageRows = data.subscribers
	const pagination = {
		page,
		pageSize,
		rowCount,
		pageCount: Math.max(1, Math.ceil(rowCount / pageSize)),
		setPage,
		setPageSize: (size: number): void => {
			setPageSize(size)
			setPage(0)
		},
	}
	return (
		<TableCard className={SUBTABLE_CARD_CLASS}>
			<div className={TABLE_SCROLL_CLASS}>
				<table className={cn(TABLE_CLASS, "table-auto!")}>
					<thead className={TABLE_HEAD_CLASS}>
						<tr>
							<SortableHeader sort={sort} sortKey="subscriber" label="Follower" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="email" label="Email" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="plan" label="Plan" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="signup" label="Signup" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="lastLogin" label="Last login" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="subscribed" label="Followed" className="py-2 pr-4" />
							<SortableHeader
								sort={sort}
								sortKey="emails"
								label="Emails"
								tooltip="Whether the topic's emails reach this follower"
								className="py-2 pr-4"
							/>
							<SortableHeader
								sort={sort}
								sortKey="emailed"
								label="Emailed"
								tooltip="Emails this follower received from the topic"
								className="py-2 pr-4"
							/>
							<SortableHeader
								sort={sort}
								sortKey="lastEmail"
								label="Last email"
								tooltip="When the topic last emailed this follower"
								className="py-2"
							/>
						</tr>
					</thead>
					<tbody>
						{pageRows.map((topicSubscriber) => (
							<tr key={topicSubscriber.userId} className="border-b last:border-b-0">
								<td className="py-2 pr-4">
									<UserNameLink user={topicSubscriber} />
								</td>
								{/* the email links to the subscriber's activity page, and the plan to their account page */}
								<td className="py-2 pr-4">
									<UserEmailLink user={topicSubscriber} />
								</td>
								<td className="py-2 pr-4">
									<UserPlanLink user={topicSubscriber} />
								</td>
								<td className="py-2 pr-4">{toDateLabel(topicSubscriber.signedUpAt)}</td>
								{/* a subscriber who has not signed in since the column was added has no date to show */}
								<td className="py-2 pr-4">{toDateLabel(topicSubscriber.lastLoginAt)}</td>
								<td className="py-2 pr-4">{toDateLabel(topicSubscriber.subscribedAt)}</td>
								<td className="py-2 pr-4">{topicSubscriber.isEmailEnabled ? "on" : "off"}</td>
								<td className="py-2 pr-4">{topicSubscriber.emailCount}</td>
								<td className="py-2">{toDateLabel(topicSubscriber.lastEmailedAt)}</td>
							</tr>
						))}
					</tbody>
					<tfoot>
						<tr className="text-muted-foreground">
							<td className="py-2 pr-4">{`Total ${toCountLabel(rowCount, "follower")}`}</td>
							<td colSpan={5} />
							<td className="py-2 pr-4">{`${emailOnCount}/${rowCount} on`}</td>
							<td className="py-2 pr-4">{`${totalEmailCount} sent`}</td>
							<td />
						</tr>
					</tfoot>
				</table>
			</div>
			<TablePagination {...pagination} />
		</TableCard>
	)
}
