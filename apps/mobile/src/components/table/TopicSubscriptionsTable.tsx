import { sendDeleteSubscription, sendSubscriptionEmail, sendTopicSubscription } from "@carlnotes/client/topicClient"
import type { SubscriptionRow } from "@carlnotes/contracts/activity"
import {
	TopicSubscriptionsTable as SharedTopicSubscriptionsTable,
	type TopicSubscriptionsTableElements,
} from "@carlnotes/core/components/TopicSubscriptionsTable"
import { acceptTopicInvite, declineTopicInvite } from "@carlnotes/core/stores/topicInviteStore"
import { X } from "lucide-react-native"
import { View } from "react-native"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TeamLink } from "@/components/team/TeamLink"
import { usePageMutation } from "@/hooks/usePageMutation"
import { offerPushPermission } from "@/pushPermission"
import { DataTable } from "./DataTable"
import { TableConfirmAlert } from "./TableConfirmAlert"
import { TopicNameLink } from "./TopicNameLink"

/**
 * Renders the web's subscriptions table through native switches and the system alert, one change at a time.
 */
export function TopicSubscriptionsTable({
	subscriptions,
	onReloadPage,
}: {
	subscriptions: SubscriptionRow[]
	onReloadPage: () => void
}) {
	// one change at a time, with a failed one kept on screen
	const mutation = usePageMutation(onReloadPage)

	// accept a pending invite or flip a follow, leaving its Emails switch as it is, and explain the notifications a followed topic can send
	async function handleActiveChange(subscription: SubscriptionRow, isActive: boolean): Promise<void> {
		if (subscription.inviteId) {
			const inviteError = await acceptTopicInvite(subscription.inviteId)
			if (inviteError) {
				onReloadPage()
				throw new Error(inviteError)
			}
		} else {
			await sendTopicSubscription(subscription.topicId, isActive, { isEmailPreferenceKept: true })
		}
		if (isActive) {
			void offerPushPermission()
		}
	}
	return (
		<View className="gap-2">
			<SharedTopicSubscriptionsTable
				subscriptions={subscriptions}
				isDisabled={mutation.isPending}
				onActiveChange={(subscription, isActive) => void mutation.run(() => handleActiveChange(subscription, isActive))}
				onEmailChange={(subscription, isEnabled) =>
					void mutation.run(() => sendSubscriptionEmail(subscription.topicId, isEnabled))
				}
				onDelete={(subscription) =>
					mutation.run(() =>
						subscription.inviteId
							? declineTopicInvite(subscription.inviteId)
							: sendDeleteSubscription(subscription.topicId),
					)
				}
				elements={TOPIC_SUBSCRIPTIONS_TABLE_ELEMENTS}
			/>
			{mutation.error && <Text className="text-destructive">{mutation.error}</Text>}
		</View>
	)
}

// the native table with its sorting and pagination, links, switches, and the delete button
const TOPIC_SUBSCRIPTIONS_TABLE_ELEMENTS: TopicSubscriptionsTableElements = {
	Table: DataTable,
	Text: ({ children }) => <Text className="text-sm text-muted-foreground">{children}</Text>,
	TopicName: ({ topic, invitedLabel }) => (
		<View>
			<TopicNameLink topic={topic} />
			{invitedLabel && <Text className="text-sm">{invitedLabel}</Text>}
		</View>
	),
	TeamLink,
	UserProfileLink,
	Switch: PreferenceSwitch,
	RemoveButton: ({ action, topicName, isDisabled, onPress }) => (
		<Button
			variant="ghost"
			size="icon-sm"
			accessibilityLabel={`${action} ${topicName}`}
			disabled={isDisabled}
			onPress={onPress}
		>
			<Icon as={X} className="size-4" />
		</Button>
	),
	Confirmation: TableConfirmAlert,
}
