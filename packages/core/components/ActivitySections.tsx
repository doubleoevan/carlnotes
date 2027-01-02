import { fetchActivityInvites, fetchActivitySubscriptions } from "@carlnotes/client/activityClient"
import type { ActivityResponse } from "@carlnotes/contracts/activity"
import { toInvitePath } from "@carlnotes/contracts/seo"
import { toUtcDateText } from "@carlnotes/contracts/time"
import type { ComponentType, ReactNode } from "react"
import { toSectionCountLabel } from "../lib/labels"
import { toTransferNoticeLine, type UpdateLine } from "../lib/updateCounts"
import { useTransferNotices } from "../stores/transferNoticeStore"
import { SortedTablePage, type TablePageFailedElement } from "./SortedTablePage"

type Container = ComponentType<{ children: ReactNode }>
export type ActivitySectionsElements = {
	// the sections, both open at first
	Sections: Container
	Section: ComponentType<{
		value: "transfers" | "subscriptions" | "invites"
		title: string
		countLabel?: string
		children: ReactNode
	}>
	// an empty section's card, with its muted line and the link that starts one
	EmptyCard: Container
	EmptyText: ComponentType<{ children: string }>
	EmptyLink: ComponentType<{ href: string; children: string }>
	// the card of the Transfer Offers, and the row of one Transfer Offer, which links to its page
	TransferNoticesCard: Container
	TransferNoticeRow: ComponentType<{
		href: string
		updateLine: UpdateLine
		openUntilLine: string | null
		isLast: boolean
	}>
	LoadFailed: TablePageFailedElement
}

// the fields of the Activity payload that the sections show. the counts are absent on a payload that holds every row
export type ActivitySectionsPayload = Pick<
	ActivityResponse,
	"subscriptions" | "subscriptionCounts" | "invites" | "inviteCounts"
>

/**
 * Composes the Activity page's sections: Transfer Offers, the topics a user follows, and the topic invites they sent.
 * Each section has a count. Without Transfer Offers their section is left out, and the others show an empty card.
 */
export function ActivitySections({
	activity: { subscriptions, subscriptionCounts, invites, inviteCounts },
	viewedUserId,
	isOwnView,
	renderSubscriptionsTable,
	renderInvitesTable,
	elements: {
		Sections,
		Section,
		EmptyCard,
		EmptyText,
		EmptyLink,
		TransferNoticesCard,
		TransferNoticeRow: TransferNoticeElement,
		LoadFailed,
	},
}: {
	activity: ActivitySectionsPayload
	// the user an admin reads, or undefined on the user's own page
	viewedUserId?: string
	// false for an admin reading another user's activity, whose empty sections say so plainly
	isOwnView: boolean
	renderSubscriptionsTable: (subscriptions: ActivityResponse["subscriptions"]) => ReactNode
	renderInvitesTable: (invites: ActivityResponse["invites"]) => ReactNode
	elements: ActivitySectionsElements
}) {
	// an empty section asks its owner to start one, and tells an admin there is nothing
	const toEmptyCard = (linkText: string, emptyText: string) => (
		<EmptyCard>
			{isOwnView ? (
				<>
					<EmptyLink href="/">{linkText}</EmptyLink>
					<EmptyText> You know the one.</EmptyText>
				</>
			) : (
				<EmptyText>{emptyText}</EmptyText>
			)}
		</EmptyCard>
	)
	const subscriptionRowCount = subscriptionCounts?.rowCount ?? subscriptions.length
	const sentInviteCount = inviteCounts?.rowCount ?? invites.length
	const transferNotices = useTransferNotices()
	return (
		<Sections>
			{/* the user's own Transfer Offers. on another user's page, the store holds the reading admin's offers */}
			{isOwnView && transferNotices.length > 0 && (
				<Section
					value="transfers"
					title="Inspection offers"
					countLabel={toSectionCountLabel(transferNotices.length, "offer")}
				>
					<TransferNoticesCard>
						{transferNotices.map((transferNotice, index) => (
							<TransferNoticeElement
								key={transferNotice.offerToken}
								href={toInvitePath(transferNotice.offerToken)}
								updateLine={toTransferNoticeLine(transferNotice)}
								openUntilLine={
									transferNotice.offerOutcome
										? null
										: `Open until ${toUtcDateText(new Date(transferNotice.offerExpiresAt))}`
								}
								isLast={index === transferNotices.length - 1}
							/>
						))}
					</TransferNoticesCard>
				</Section>
			)}

			{/* the user's subscriptions with their active and email preferences, and the invites sent to them */}
			<Section
				value="subscriptions"
				title="Topics you follow"
				countLabel={toSectionCountLabel(subscriptionRowCount, "topic")}
			>
				{subscriptions.length > 0 ? (
					<SortedTablePage
						loadedRows={subscriptions}
						rowCount={subscriptionRowCount}
						queryKey={["activity-subscriptions", viewedUserId, subscriptionCounts]}
						initialSortKey="subscribed"
						fetchRows={(table, signal) => fetchActivitySubscriptions({ table, userId: viewedUserId, signal })}
						footerTotals={subscriptionCounts}
						LoadFailed={LoadFailed}
						failedMessage="Couldn't load the topics you follow."
						renderTable={renderSubscriptionsTable}
					/>
				) : (
					toEmptyCard("Follow a topic.", "No subscriptions.")
				)}
			</Section>

			{/* the invites the user sent */}
			<Section value="invites" title="Your topic invites" countLabel={toSectionCountLabel(sentInviteCount, "invite")}>
				{invites.length > 0 ? (
					<SortedTablePage
						loadedRows={invites}
						rowCount={sentInviteCount}
						queryKey={["activity-invites", viewedUserId, inviteCounts]}
						initialSortKey="invited"
						fetchRows={(table, signal) => fetchActivityInvites({ table, userId: viewedUserId, signal })}
						footerTotals={inviteCounts}
						LoadFailed={LoadFailed}
						failedMessage="Couldn't load your topic invites."
						renderTable={renderInvitesTable}
					/>
				) : (
					toEmptyCard("Share a topic.", "No invites.")
				)}
			</Section>
		</Sections>
	)
}
