import { sendSubscriptionEmail } from "@carlnotes/client/topicClient"
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import {
	type OwnerTopicsTableElements,
	OwnerTopicsTable as SharedOwnerTopicsTable,
} from "@carlnotes/core/components/OwnerTopicsTable"
import { TopicMonthScans } from "@carlnotes/core/components/TopicMonthScans"
import type { ServerCardPages } from "@carlnotes/core/hooks/useServerPagedCards"
import { toCentsLabel } from "@carlnotes/core/lib/labels"
import { ownerTopicSortValues } from "@carlnotes/core/lib/ownerTopicsTableColumns"
import { ChevronDown } from "lucide-react-native"
import { Fragment } from "react"
import { View } from "react-native"
import { LoadFailedNotice } from "@/components/common/LoadFailedNotice"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { Sheet } from "@/components/common/Sheet"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TeamLink } from "@/components/team/TeamLink"
import { TopicVisibility } from "@/components/topic/TopicInfo"
import { usePageMutation } from "@/hooks/usePageMutation"
import { DataTable } from "./DataTable"
import { EmptyListCard } from "./TableCard"
import { TopicNameLink } from "./TopicNameLink"
import { TopicScansTable } from "./TopicScansTable"

/**
 * Renders the web's owner topic table, with a topic's scans in a native sheet.
 */
export function OwnerTopicsTable({
	topics,
	tablePages,
	profileUserId,
	onReloadPage,
}: {
	topics: OwnerTopic[]
	// the server's pages of the topics, or undefined for a table that holds every topic
	tablePages?: ServerCardPages<OwnerTopic>
	// on a profile, the person whose rows show the owner's controls
	profileUserId?: string
	onReloadPage: () => void
}) {
	// an email change saves, then the page reloads, and a failed one stays under the table
	const mutation = usePageMutation(onReloadPage)
	return (
		<View className="gap-2">
			<SharedOwnerTopicsTable
				topics={topics}
				tablePages={tablePages}
				profileUserId={profileUserId}
				isPending={mutation.isPending}
				onEmailChange={(topic, isEnabled) =>
					void mutation.run(() => sendSubscriptionEmail(topic.id, isEnabled, topic.ownerUserId))
				}
				elements={OWNER_TOPICS_TABLE_ELEMENTS}
			/>
			{mutation.error && <Text className="text-sm text-destructive">{mutation.error}</Text>}
		</View>
	)
}

// the native cells, the fixed-column table, and a row's scans in a sheet over the screen
const OWNER_TOPICS_TABLE_ELEMENTS: OwnerTopicsTableElements = {
	Text: ({ children }) => <Text className="text-sm text-muted-foreground">{children}</Text>,
	Name: ({ topic }) => <TopicNameLink topic={topic} />,
	TeamLink,
	UserProfileLink,
	Visibility: ({ visibility }) => <TopicVisibility visibility={visibility} />,
	EmailSwitch: ({ topic, isDisabled, onChange }) => (
		<PreferenceSwitch
			label={`${topic.name} emails`}
			isChecked={topic.isEmailEnabled}
			isDisabled={isDisabled}
			onChange={onChange}
		/>
	),
	SubscribersToggle: ({ topic }) => <Text className="text-sm text-muted-foreground">{topic.subscriberCount}</Text>,
	CostToggle: ({ topic, onToggle }) => (
		<Button variant="link" className="px-0" accessibilityLabel={`Brew costs for ${topic.name}`} onPress={onToggle}>
			<Text>{toCentsLabel(topic.monthCostCents)}</Text>
			<Icon as={ChevronDown} className="size-4 text-link" />
		</Button>
	),
	Detail: ({ topic, onClose }) => (
		<Sheet title="Brew costs" onClose={onClose}>
			<TopicMonthScans
				topic={topic}
				LoadFailed={LoadFailedNotice}
				renderTable={(scans) => <TopicScansTable topic={topic} scans={scans} />}
			/>
		</Sheet>
	),
	Table: ({ topics, columns, renderDetail }) => (
		<>
			<DataTable rows={topics} columns={columns} valueByKey={ownerTopicSortValues} getRowId={(topic) => topic.id} />
			{topics.map((topic) => (
				<Fragment key={topic.id}>{renderDetail(topic)}</Fragment>
			))}
		</>
	),
	EmptyCard: ({ text }) => <EmptyListCard text={text} />,
}
