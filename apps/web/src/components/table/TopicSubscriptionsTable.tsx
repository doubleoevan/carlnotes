import { WRITE_FAILED_TEXT } from "@carlnotes/client/clientWrite"
import { sendDeleteSubscription, sendSubscriptionEmail, sendTopicSubscription } from "@carlnotes/client/topicClient"
import type { SubscriptionRow } from "@carlnotes/contracts/activity"
import {
	TopicSubscriptionsTable as SharedTopicSubscriptionsTable,
	type TopicSubscriptionsTableElements,
} from "@carlnotes/core/components/TopicSubscriptionsTable"
import { acceptTopicInvite, declineTopicInvite } from "@carlnotes/core/stores/topicInviteStore"
import { toast } from "sonner"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { Switch } from "@/components/primitives/switch"
import { TeamLink } from "@/components/team/TeamLink"
import { NEXT_SCAN_DISCLAIMER } from "@/lib/utils"
import { DataTable } from "./DataTable"
import { TableConfirmDialog } from "./TableConfirmDialog"
import { TooltipRemoveButton } from "./TooltipRemoveButton"
import { TopicNameLink } from "./TopicNameLink"

/**
 * The Activity page's subscriptions table lets the user manage follows, emails and invitations.
 * The server decides which Topics are active.
 */
export function TopicSubscriptionsTable({
	subscriptions,
	onReloadPage,
	isReadOnly = false,
}: {
	subscriptions: SubscriptionRow[]
	onReloadPage: () => void
	// an admin reading another user's page sees disabled controls and no delete button
	isReadOnly?: boolean
}) {
	// reload expired invitations as well as successful changes
	async function handleActiveChange(subscription: SubscriptionRow, isActive: boolean): Promise<void> {
		if (subscription.inviteId) {
			const inviteError = await acceptTopicInvite(subscription.inviteId)
			if (inviteError) {
				toast.error(inviteError)
				onReloadPage()
				return
			}
		} else {
			await sendTopicSubscription(subscription.topicId, isActive, { isEmailPreferenceKept: true })
		}

		// explain when new findings become available on an invite-only Topic
		if (subscription.inviteId || (isActive && subscription.visibility === "invite")) {
			toast(`You are now following this topic.\n${NEXT_SCAN_DISCLAIMER}`)
		}
		onReloadPage()
	}

	// flip the email preference on the server, independent of the active state
	async function handleEmailChange(subscription: SubscriptionRow, isEmailEnabled: boolean): Promise<void> {
		await sendSubscriptionEmail(subscription.topicId, isEmailEnabled)
		onReloadPage()
	}

	// permanently remove the subscription, or decline the pending invite
	async function handleDelete(subscription: SubscriptionRow): Promise<void> {
		if (subscription.inviteId) {
			await declineTopicInvite(subscription.inviteId)
		} else {
			await sendDeleteSubscription(subscription.topicId)
		}
		onReloadPage()
	}

	return (
		<SharedTopicSubscriptionsTable
			subscriptions={subscriptions}
			isReadOnly={isReadOnly}
			onActiveChange={(subscription, isActive) =>
				void handleActiveChange(subscription, isActive).catch(handleSubscriptionError)
			}
			onEmailChange={(subscription, isEnabled) => void handleEmailChange(subscription, isEnabled)}
			onDelete={(subscription) => handleDelete(subscription).catch(handleSubscriptionError)}
			elements={TOPIC_SUBSCRIPTIONS_TABLE_ELEMENTS}
		/>
	)
}

// keep an unanswered invitation available for retry if the request fails
function handleSubscriptionError(): void {
	toast.error(WRITE_FAILED_TEXT)
}

// the web's card and pagination, links, switches, and the delete button with its tooltip
export const TOPIC_SUBSCRIPTIONS_TABLE_ELEMENTS: TopicSubscriptionsTableElements = {
	Table: (props) => <DataTable {...props} className="mb-4" />,
	Text: ({ children }) => <span>{children}</span>,
	TopicName: ({ topic, invitedLabel }) => (
		<>
			<TopicNameLink topic={topic} />
			{invitedLabel && <span className="block">{invitedLabel}</span>}
		</>
	),
	TeamLink: ({ team }) => <TeamLink team={team} label="" className="whitespace-nowrap" />,
	UserProfileLink: ({ user }) => <UserProfileLink user={user} className="whitespace-nowrap" />,
	Switch: ({ label, isChecked, isDisabled, onChange }) => (
		<Switch checked={isChecked} disabled={isDisabled} onCheckedChange={onChange} aria-label={label} />
	),
	RemoveButton: ({ action, topicName, isDisabled, onPress }) => (
		<TooltipRemoveButton action={action} name={topicName} isDisabled={isDisabled} onPress={onPress} />
	),
	Confirmation: TableConfirmDialog,
}
