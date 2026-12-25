import { fetchActivityInvites, fetchActivitySubscriptions } from "@carlnotes/client/activityClient"
import type { ActivityResponse } from "@carlnotes/contracts/activity"
import type { ComponentType, ReactNode } from "react"
import { toSectionCountLabel } from "../lib/labels"
import { SortedTablePage, type TablePageFailedElement } from "./SortedTablePage"

type Container = ComponentType<{ children: ReactNode }>
export type ActivitySectionsElements = {
	// the sections, both open at first
	Sections: Container
	Section: ComponentType<{
		value: "subscriptions" | "invites"
		title: string
		countLabel?: string
		children: ReactNode
	}>
	// an empty section's card, with its muted line and the link that starts one
	EmptyCard: Container
	EmptyText: ComponentType<{ children: string }>
	EmptyLink: ComponentType<{ href: string; children: string }>
	LoadFailed: TablePageFailedElement
}

// the fields of the Activity payload that the sections show. the counts are absent on a payload that holds every row
export type ActivitySectionsPayload = Pick<
	ActivityResponse,
	"subscriptions" | "subscriptionCounts" | "invites" | "inviteCounts"
>

/**
 * Composes the Activity page's sections: the topics a user follows, then the topic invites they sent, each with its
 * count and its table or its empty card.
 */
export function ActivitySections({
	activity: { subscriptions, subscriptionCounts, invites, inviteCounts },
	viewedUserId,
	isOwnView,
	renderSubscriptionsTable,
	renderInvitesTable,
	elements: { Sections, Section, EmptyCard, EmptyText, EmptyLink, LoadFailed },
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
	return (
		<Sections>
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
