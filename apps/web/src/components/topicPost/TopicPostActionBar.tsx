// the web's elements of a Topic Post page's top row: the Topic page's own Join Team, Team Up, and Follow buttons on the
// left, and the highlighted Publish beside the Topic Post's status, or the highlighted Share, on the right
import { sendTopicSubscription } from "@carlnotes/client/topicClient"
import type {
	TopicPostActionBarElements,
	TopicPostPublishButtonProps,
	TopicPostTopicButtonProps,
} from "@carlnotes/core/components/TopicPostActionBar"
import { SUBSCRIBE_FAILED_TEXT } from "@carlnotes/core/lib/topicActions"
import { cn } from "@carlnotes/nightshift/classNames"
import { useNavigate } from "@tanstack/react-router"
import { Share } from "lucide-react"
import type { ReactNode } from "react"
import { toast } from "sonner"
import { toSignupNavigation } from "@/components/session/signupPrompts"
import { AddTopicToTeamButton } from "@/components/team/AddTopicToTeamButton"
import { JoinTeamButton } from "@/components/team/JoinTeamButton"
import { SubscribeButton } from "@/components/topic/TopicPageHeader"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS, PAGE_BUTTON_ROW_CLASS, SKELETON_SHAPE_CLASS } from "@/lib/styleClasses"

// the row's elements, which the Topic Post's page passes to the shared top row
export const TOPIC_POST_ACTION_BAR_ELEMENTS: TopicPostActionBarElements = {
	Row: TopicPostActionBarRow,
	TopicButton: TopicPostTopicButton,
	PublishButton: TopicPostPublishButton,
	ShareButton: ({ label, onPress }) => (
		<button type="button" onClick={onPress} className={HIGHLIGHTED_PAGE_BUTTON_CLASS}>
			<Share className="size-4" />
			{label}
		</button>
	),
	ButtonSkeleton: () => <div className={cn(SKELETON_SHAPE_CLASS, "h-9 w-22 rounded-md")} />,
}

// the Topic's button at the left, and Publish or Share at the right, as the Topic page's row places its own
function TopicPostActionBarRow({ left, right }: { left: ReactNode; right: ReactNode }) {
	return (
		<div className={PAGE_BUTTON_ROW_CLASS}>
			<div className="flex flex-wrap items-start gap-2">{left}</div>
			<div className="flex flex-wrap items-center justify-end gap-2">{right}</div>
		</div>
	)
}

// Join Team, Team Up, or Follow in the Topic page's plain style. a visitor's Follow opens the signup
function TopicPostTopicButton({ topic, topicAction, isSignedIn, onChanged }: TopicPostTopicButtonProps) {
	const navigate = useNavigate()

	// follow the Topic or stop following it, then read it again. a visitor signs up first
	const handleSubscriptionToggle = async (): Promise<void> => {
		if (!isSignedIn) {
			void navigate(toSignupNavigation("subscribe"))
			return
		}
		try {
			await sendTopicSubscription(topic.id, !topic.isSubscribed)
			onChanged()
		} catch {
			toast.error(SUBSCRIBE_FAILED_TEXT)
		}
	}

	// the button the Topic page's rules pick
	if (topicAction === "join" && topic.teamLink) {
		return (
			<JoinTeamButton
				teamId={topic.teamLink.teamId}
				teamName={topic.teamLink.name}
				hasJoinRequest={topic.hasRequestedToJoin}
				isSignedIn={isSignedIn}
				isHighlighted={false}
				onChangeRequest={onChanged}
			/>
		)
	}
	if (topicAction === "team-up") {
		return <AddTopicToTeamButton topic={topic} isSignedIn={isSignedIn} onTopicTeamsChanged={onChanged} />
	}
	return <SubscribeButton topic={topic} isSignedIn={isSignedIn} onToggle={() => void handleSubscriptionToggle()} />
}

// the Topic Post's status in muted text, then the highlighted Publish
function TopicPostPublishButton({ statusLabel, label, isDisabled, onPress }: TopicPostPublishButtonProps) {
	return (
		<>
			{statusLabel && <span className="text-muted-foreground text-sm">{statusLabel}</span>}
			<button
				type="button"
				disabled={isDisabled}
				onClick={onPress}
				className={cn(HIGHLIGHTED_PAGE_BUTTON_CLASS, "disabled:pointer-events-none disabled:opacity-50")}
			>
				{label}
			</button>
		</>
	)
}
