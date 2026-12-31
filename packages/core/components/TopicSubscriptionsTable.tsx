import { type SubscriptionRow, toTopicInviteBadge } from "@carlnotes/contracts/activity"
import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TeamIdentity } from "@carlnotes/contracts/teamIdentity"
import { type ComponentType, useContext, useState } from "react"
import { TablePageContext } from "../hooks/useTablePage"
import type { ConfirmationProps, SortedTableElement, TableTopic } from "../lib/tableElements"
import { subscriptionSortValues, toTopicSubscriptionsTableColumns } from "../lib/topicSubscriptionsTableColumns"

export type TopicSubscriptionsTableElements = {
	Table: SortedTableElement
	Text: ComponentType<{ children: string }>
	// the topic's name linked to its page, with the Invited line under a pending invite's
	TopicName: ComponentType<{ topic: TableTopic; invitedLabel: string | null }>
	TeamLink: ComponentType<{ team: TeamIdentity }>
	UserProfileLink: ComponentType<{ user: ProfileIdentity }>
	Switch: ComponentType<{
		label: string
		isChecked: boolean
		isDisabled: boolean
		onChange: (isChecked: boolean) => void
	}>
	// the delete button, labeled with what it deletes and the topic it names
	RemoveButton: ComponentType<{ action: string; topicName: string; isDisabled: boolean; onPress: () => void }>
	Confirmation: ComponentType<ConfirmationProps>
}

/**
 * Lists the topics a user follows and the topic invites waiting for their answer: the owner, when each was followed,
 * the Active and Emails switches, and the delete button with its confirmation.
 */
export function TopicSubscriptionsTable({
	subscriptions,
	isReadOnly = false,
	isDisabled = false,
	onActiveChange,
	onEmailChange,
	onDelete,
	isRemovable = () => true,
	elements: { Table, Text, TopicName, TeamLink, UserProfileLink, Switch, RemoveButton, Confirmation },
}: {
	subscriptions: SubscriptionRow[]
	// an admin reading another user's page sees disabled switches and no delete button
	isReadOnly?: boolean
	// true while a change is on its way
	isDisabled?: boolean
	onActiveChange: (subscription: SubscriptionRow, isActive: boolean) => void
	// flips a row's emails, or undefined for a table without the Emails column
	onEmailChange?: (subscription: SubscriptionRow, isEnabled: boolean) => void
	// deletes a subscription, or declines a pending invite
	onDelete: (subscription: SubscriptionRow) => Promise<void>
	// whether a row shows its delete button, every row's by default
	isRemovable?: (subscription: SubscriptionRow) => boolean
	elements: TopicSubscriptionsTableElements
}) {
	// the row waiting for its delete confirmation, or null
	const [subscriptionToDelete, setSubscriptionToDelete] = useState<SubscriptionRow | null>(null)

	// the shared column composition and totals
	const table = useContext(TablePageContext)
	const columns = toTopicSubscriptionsTableColumns({
		table,
		subscriptions,
		renderText: (text) => <Text>{text}</Text>,
		renderName: (subscription) => (
			<TopicName
				topic={{
					id: subscription.topicId,
					name: subscription.name,
					latestPodcastEpisode: subscription.latestPodcastEpisode,
					pendingTopicInvite: isReadOnly ? null : toTopicInviteBadge(subscription),
				}}
				invitedLabel={subscription.inviteId ? "Invited" : null}
			/>
		),
		renderOwner: (subscription) =>
			subscription.team ? <TeamLink team={subscription.team} /> : <UserProfileLink user={subscription.owner} />,
		renderActive: (subscription) => (
			<Switch
				label={subscription.inviteId ? `Accept the invite to ${subscription.name}` : `Follow ${subscription.name}`}
				isChecked={subscription.isActive}
				isDisabled={isReadOnly || isDisabled}
				onChange={(isActive) => onActiveChange(subscription, isActive)}
			/>
		),
		renderEmails:
			onEmailChange &&
			((subscription) => (
				<Switch
					label={`${subscription.name} emails`}
					isChecked={subscription.isEmailEnabled}
					isDisabled={isReadOnly || isDisabled || Boolean(subscription.inviteId)}
					onChange={(isEnabled) => onEmailChange(subscription, isEnabled)}
				/>
			)),
		renderRemove: (subscription) =>
			!isReadOnly &&
			isRemovable(subscription) && (
				<RemoveButton
					action={subscription.inviteId ? "Delete the invite to" : "Unfollow"}
					topicName={subscription.name}
					isDisabled={isDisabled}
					onPress={() => setSubscriptionToDelete(subscription)}
				/>
			),
	})
	return (
		<>
			{/* newest followed first */}
			<Table
				rows={subscriptions}
				columns={columns}
				valueByKey={subscriptionSortValues}
				initialSort={{ key: "subscribed", isDescending: true }}
				getRowId={(subscription) => subscription.topicId}
			/>
			{/* the delete confirmation, mounted only while a row waits for it */}
			{subscriptionToDelete && (
				<Confirmation
					{...toSubscriptionDeleteConfirmation(subscriptionToDelete)}
					onConfirm={async () => {
						await onDelete(subscriptionToDelete)
						setSubscriptionToDelete(null)
					}}
					onClose={() => setSubscriptionToDelete(null)}
				/>
			)}
		</>
	)
}

// what unfollowing a topic or deleting a pending invite says before it goes
function toSubscriptionDeleteConfirmation(
	subscription: SubscriptionRow,
): Omit<ConfirmationProps, "onConfirm" | "onClose"> {
	const isInvite = subscription.inviteId !== null
	return {
		title: isInvite ? "Delete this invite?" : "Unfollow this topic?",
		confirmLabel: isInvite ? "Delete invite" : "Unfollow",
		cancelLabel: "Keep it",
		body: {
			beforeTarget: isInvite ? "Your invite to " : "You stop following ",
			target: subscription.name,
			afterTarget: isInvite ? " goes away, and whoever sent it is not told." : ".",
			targetHref: toTopicPath({ id: subscription.topicId, name: subscription.name }),
		},
	}
}
