// the app's elements of a Topic Post screen's top row: the Topic screen's own Join Team, Team Up, and Follow buttons
// on the left, and the highlighted Publish beside the Topic Post's status, or the highlighted Share, on the right
import { showClientError } from "@carlnotes/client/apiClient"
import type {
	TopicPostActionBarElements,
	TopicPostPublishButtonProps,
	TopicPostTopicButtonProps,
} from "@carlnotes/core/components/TopicPostActionBar"
import { SUBSCRIBE_FAILED_TEXT } from "@carlnotes/core/lib/topicActions"
import { cn } from "@carlnotes/nightshift/classNames"
import { usePathname } from "expo-router"
import { PawPrint, Share as ShareIcon } from "lucide-react-native"
import type { ReactNode } from "react"
import { View } from "react-native"
import { toActiveIconProps } from "@/activeIconProps"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { AddTopicToTeamButton } from "@/components/team/AddTopicToTeamButton"
import { JoinTeamButton } from "@/components/team/JoinTeamButton"
import { openSubscribeSignup, toggleTopicSubscription } from "@/components/topic/TopicPageActions"
import {
	HIGHLIGHTED_PAGE_BUTTON_CLASS,
	PAGE_BUTTON_ROW_CLASS,
	PLAIN_PAGE_BUTTON_CLASS,
	PLAIN_PAGE_BUTTON_ICON_CLASS,
	PLAIN_PAGE_BUTTON_TEXT_CLASS,
} from "@/pageButtonClasses"
import { SKELETON_SHAPE_CLASS } from "@/sectionClasses"

// the row's elements, which the Topic Post's screen passes to the shared top row
export const TOPIC_POST_ACTION_BAR_ELEMENTS: TopicPostActionBarElements = {
	Row: TopicPostActionBarRow,
	TopicButton: TopicPostTopicButton,
	PublishButton: TopicPostPublishButton,
	ShareButton: ({ label, onPress }) => (
		<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} accessibilityLabel={label} onPress={onPress}>
			<Icon as={ShareIcon} className="size-4" />
			<Text>{label}</Text>
		</Button>
	),
	ButtonSkeleton: () => <View className={cn(SKELETON_SHAPE_CLASS, "h-9 w-22 rounded-md")} />,
}

// the Topic's button at the left, and Publish or Share at the right, as the Topic screen's row places its own
function TopicPostActionBarRow({ left, right }: { left: ReactNode; right: ReactNode }) {
	return (
		<View className={cn("mb-2", PAGE_BUTTON_ROW_CLASS)}>
			<View>{left}</View>
			<View className="flex-row flex-wrap items-center justify-end gap-2">{right}</View>
		</View>
	)
}

// Join Team, Team Up, or Follow in the Topic screen's plain style. a visitor's Follow opens the sign-up
function TopicPostTopicButton({ topic, topicAction, isSignedIn, onChanged }: TopicPostTopicButtonProps) {
	const pathname = usePathname()

	// follow the Topic or stop following it, then read it again. a visitor signs up first and returns to the Topic Post
	const handleSubscriptionToggle = async (): Promise<void> => {
		if (!isSignedIn) {
			openSubscribeSignup(pathname)
			return
		}
		try {
			await toggleTopicSubscription(topic)
			onChanged()
		} catch {
			showClientError(SUBSCRIBE_FAILED_TEXT)
		}
	}

	// the button the Topic screen's rules pick
	if (topicAction === "join" && topic.teamLink) {
		return (
			<JoinTeamButton
				teamId={topic.teamLink.teamId}
				name={topic.teamLink.name}
				hasRequestedToJoin={topic.hasRequestedToJoin}
				isHighlighted={false}
				onChanged={onChanged}
			/>
		)
	}
	if (topicAction === "team-up") {
		return <AddTopicToTeamButton topic={topic} onTopicTeamsChanged={onChanged} />
	}

	// Follow, or Unfollow with the paw filled once followed
	const subscriptionLabel = topic.isSubscribed ? "Unfollow" : "Follow"
	return (
		<Button
			variant="outline"
			className={PLAIN_PAGE_BUTTON_CLASS}
			accessibilityLabel={subscriptionLabel}
			accessibilityState={{ selected: topic.isSubscribed }}
			onPress={() => void handleSubscriptionToggle()}
		>
			<Icon as={PawPrint} {...toActiveIconProps(topic.isSubscribed, PLAIN_PAGE_BUTTON_ICON_CLASS)} />
			<Text className={PLAIN_PAGE_BUTTON_TEXT_CLASS}>{subscriptionLabel}</Text>
		</Button>
	)
}

// the Topic Post's status in muted text, then the highlighted Publish
function TopicPostPublishButton({ statusLabel, label, isDisabled, onPress }: TopicPostPublishButtonProps) {
	return (
		<>
			{statusLabel && <Text className="text-sm text-muted-foreground">{statusLabel}</Text>}
			<Button
				className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
				accessibilityLabel={label}
				disabled={isDisabled}
				onPress={onPress}
			>
				<Text>{label}</Text>
			</Button>
		</>
	)
}
