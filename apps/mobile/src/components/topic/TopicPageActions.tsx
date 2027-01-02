import { showClientError } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { type FetchTopicPageOptions, sendDeleteTopic, sendTopicSubscription } from "@carlnotes/client/topicClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type NewTopicPost, useNewTopicPost } from "@carlnotes/core/hooks/useNewTopicPost"
import { toTopicEditAction } from "@carlnotes/core/lib/inspectionTopicPage"
import { toTopicPageEditablePodcastEpisodes } from "@carlnotes/core/lib/podcastEpisodeEditor"
import { PROFILE_RANK_OPTION_LABELS } from "@carlnotes/core/lib/rankDialog"
import { isTeamJoinable, isTopicTransferShown, toTopicActionLayout } from "@carlnotes/core/lib/topicActions"
import { TOPIC_POST_LABELS } from "@carlnotes/core/lib/topicPosts"
import { toDeleteTopicCopy, toDeleteTopicLine } from "@carlnotes/core/lib/topicScanPages"
import { TOPIC_TRANSFER_COPY } from "@carlnotes/core/lib/topicTransfer"
import { cn } from "@carlnotes/nightshift/classNames"
import { router } from "expo-router"
import { ArrowRightLeft, ListOrdered, PawPrint, SquarePen, Trash2 } from "lucide-react-native"
import { useState } from "react"
import { Alert, View } from "react-native"
import { InspectionStartButton } from "@/components/inspection/InspectionStartButton"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { PageActionMenu, type PageActionOption } from "@/components/search/PageActionMenu"
import { toAddTopicToTeamOption, toEditOptions, toShareTopicOption } from "@/components/search/pageActionOptions"
import { ShareTopic } from "@/components/share/ShareTopic"
import { AddTopicToTeamButton } from "@/components/team/AddTopicToTeamButton"
import { JoinTeamButton } from "@/components/team/JoinTeamButton"
import { usePageMutation } from "@/hooks/usePageMutation"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS, PAGE_BUTTON_ROW_CLASS } from "@/pageButtonClasses"
import { toPlatformPath } from "@/platformPath"
import { useTopicFeed } from "@/providers/TopicFeedProvider"
import { offerPushPermission } from "@/pushPermission"
import { openSessionScreen } from "@/sessionReturnPath"
import { type TopicDialog, TopicDialogs } from "./TopicDialogs"
import { NewTopicButton } from "./TopicHomeActions"
import { TopicScanButton } from "./TopicScanButton"

/**
 * Sends a visitor's follow to sign-up with the web's follow prompt, and returns them to the screen they followed from.
 */
export function openSubscribeSignup(returnPath: string): void {
	openSessionScreen({ screen: "/sign-up", returnPath, cta: "subscribe" })
}

/**
 * Places Topic controls according to the shared action layout.
 */
export function TopicActionBar({
	topic,
	onRefresh,
	onScanned,
}: {
	topic: TopicResponse
	onRefresh: () => void
	onScanned: (fetchTopicPageOptions?: FetchTopicPageOptions) => Promise<void>
}) {
	// place the controls by the signed-in state
	const { data: session } = authClient().useSession()
	const layout = toTopicPageActionLayout({ topic, isSignedIn: Boolean(session) })
	return (
		<View className={cn("mx-4 mt-2", PAGE_BUTTON_ROW_CLASS)}>
			{/* secondary action and primary call to action. the row's margin leaves 16 points above it, under the search
			    bar's margin, as the header's margin leaves below it */}
			<View>
				{layout.isJoinOnLeft && topic.teamLink && (
					<JoinTeamButton
						teamId={topic.teamLink.teamId}
						name={topic.teamLink.name}
						hasRequestedToJoin={topic.hasRequestedToJoin}
						isHighlighted={false}
						onChanged={onRefresh}
					/>
				)}
				{layout.isAddTopicToTeamOnLeft && <AddTopicToTeamButton topic={topic} onTopicTeamsChanged={onRefresh} />}
				{layout.isShareOnLeft && <ShareTopic topic={topic} isLabeled isIconHighlighted />}
			</View>
			<View className="flex-row flex-wrap justify-end gap-2">
				{/* Show Update on Skills and the Releases Topic, Inspect on Inspections and Brew on ordinary Topics. */}
				{isInspectionTopic(topic) ? (
					<InspectionStartButton topic={topic} onReloadTopicPage={() => onScanned()} />
				) : (
					<TopicScanButton topic={topic} onScanned={onScanned} />
				)}
				{layout.isNewTopicCallToAction && <NewTopicButton />}
				{layout.isSubscribeCallToAction && (
					<Button
						className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
						accessibilityLabel="Follow topic"
						onPress={() => openSubscribeSignup(`/topics/${topic.id}`)}
					>
						<Icon as={PawPrint} className="size-4" />
						<Text>Follow topic</Text>
					</Button>
				)}
				{layout.isJoinCallToAction && topic.teamLink && (
					<JoinTeamButton
						teamId={topic.teamLink.teamId}
						name={topic.teamLink.name}
						hasRequestedToJoin={topic.hasRequestedToJoin}
						onChanged={onRefresh}
					/>
				)}
			</View>
		</View>
	)
}

/**
 * Opens the shared Topic actions with editing, team selection, and confirmation.
 */
export function TopicPageActions({
	topic,
	title = topic ? "Topic actions" : "Home actions",
	onRefresh,
}: {
	topic?: TopicResponse
	title?: string
	onRefresh: () => void
}) {
	// retain each dialog independently of the menu that opens it
	const [dialog, setDialog] = useState<TopicDialog | null>(null)
	const mutation = usePageMutation(onRefresh)
	const feed = useTopicFeed()
	const { data: session } = authClient().useSession()

	// the New post option's create and open
	const newTopicPost = useNewTopicPost({
		topicId: topic?.id ?? "",
		openPath: (path) => router.push(toPlatformPath(path)),
		onError: showClientError,
	})

	// preserve the web's follow, team, share, edit, and delete order
	const actionOptions: PageActionOption[] = []
	if (topic) {
		const layout = toTopicPageActionLayout({ topic, isSignedIn: Boolean(session) })
		if (layout.isSubscribeInMenu) {
			actionOptions.push({
				label: topic.isSubscribed ? "Unfollow topic" : "Follow topic",
				icon: PawPrint,
				isActive: topic.isSubscribed,
				isDisabled: mutation.isPending,
				onSelect: () =>
					session
						? void mutation.run(() => toggleTopicSubscription(topic))
						: openSubscribeSignup(`/topics/${topic.id}`),
			})
		}
		actionOptions.push(...toProfileRankOptions(topic, () => setDialog("rank-profile")))
		if (layout.isAddTopicToTeamInMenu) {
			actionOptions.push(toAddTopicToTeamOption(() => setDialog("add-topic-to-team")))
		}
		actionOptions.push(...toNewTopicPostOptions(topic, newTopicPost))
		actionOptions.push(toShareTopicOption(() => setDialog("share")))
		// the editing options in the web's order, an admin's Transfer inspection, then Delete topic or Delete inspection
		actionOptions.push(...toTopicEditOptions(topic, setDialog))
		actionOptions.push(
			...toTransferTopicOptions(topic, {
				isAdminUser: isAdminRole(session?.user.role),
				onSelect: () => setDialog("transfer"),
			}),
		)
		actionOptions.push(
			...toDeleteTopicOptions(topic, {
				isDisabled: mutation.isPending,
				onDeleted: async () => {
					await feed.reheat()
					router.replace("/")
				},
			}),
		)
	}
	return (
		<>
			<PageActionMenu
				page={title.replace(/ actions$/, "")}
				options={actionOptions}
				report={topic ? { subjectKind: "topic", subjectId: topic.id, subjectLabel: topic.name } : undefined}
				hasNewTopicButton={
					!topic || toTopicPageActionLayout({ topic, isSignedIn: Boolean(session) }).isNewTopicCallToAction
				}
			/>
			{mutation.error && (
				<Text accessibilityRole="alert" className="text-xs text-destructive">
					{mutation.error}
				</Text>
			)}
			{topic && <TopicDialogs topic={topic} dialog={dialog} onClose={() => setDialog(null)} onRefresh={onRefresh} />}
		</>
	)
}

// Transfer inspection for an admin who owns the Inspection
function toTransferTopicOptions(
	topic: TopicResponse,
	{ isAdminUser, onSelect }: { isAdminUser: boolean; onSelect: () => void },
): PageActionOption[] {
	return isTopicTransferShown({ topic, isAdminUser })
		? [{ label: TOPIC_TRANSFER_COPY.title, icon: ArrowRightLeft, onSelect }]
		: []
}

// Delete topic, or Delete inspection, for the topic's editor, which confirms before it deletes
function toDeleteTopicOptions(
	topic: TopicResponse,
	{ isDisabled, onDeleted }: { isDisabled: boolean; onDeleted: () => Promise<void> },
): PageActionOption[] {
	if (!topic.canEdit) {
		return []
	}
	return [
		{
			label: toDeleteTopicCopy(topic).actionLabel,
			icon: Trash2,
			isDisabled,
			onSelect: () => confirmDeleteTopic(topic, onDeleted),
		},
	]
}

// Keep the Topic's own edit action first, followed by any editable film and episode.
function toTopicEditOptions(topic: TopicResponse, onOpenDialog: (dialog: TopicDialog) => void): PageActionOption[] {
	const { topicVideoPodcastEpisode, latestPodcastEpisode } = toTopicPageEditablePodcastEpisodes(topic)
	return toEditOptions({
		editTopic: toTopicEditAction(topic, topic.canEdit ? () => onOpenDialog("edit") : null),
		onEditTopicVideo: topicVideoPodcastEpisode ? () => onOpenDialog("edit-film") : null,
		onEditPodcastEpisode: latestPodcastEpisode ? () => onOpenDialog("edit-podcast") : null,
	})
}

// New post for whoever may publish on the topic, right above Share topic
function toNewTopicPostOptions(
	topic: TopicResponse,
	{ isCreating, createTopicPost }: NewTopicPost,
): PageActionOption[] {
	return topic.topicPosts?.canPublish
		? [{ label: TOPIC_POST_LABELS.newTopicPost, icon: SquarePen, isDisabled: isCreating, onSelect: createTopicPost }]
		: []
}

// a public topic's owner arranges their own profile's featured topics from inside the topic, as on the web
function toProfileRankOptions(topic: TopicResponse, onSelect: () => void): PageActionOption[] {
	return topic.isTopicOwner && topic.visibility === "public"
		? [{ label: PROFILE_RANK_OPTION_LABELS.topics, icon: ListOrdered, onSelect }]
		: []
}

// the signed-in state for the active Topic
type ToTopicPageActionLayoutOptions = {
	topic: TopicResponse
	isSignedIn: boolean
}

// apply the same visitor and account permissions as the web
function toTopicPageActionLayout({
	topic,
	isSignedIn,
}: ToTopicPageActionLayoutOptions): ReturnType<typeof toTopicActionLayout> {
	return toTopicActionLayout({
		topic,
		isSignedIn,
		isBookmarkedView: false,
		isJoinable: isTeamJoinable(topic),
	})
}

// require an explicit destructive choice before deleting a Topic and its history
function confirmDeleteTopic(topic: TopicResponse, onDeleted: () => Promise<void>): void {
	const deleteTopicCopy = toDeleteTopicCopy(topic)
	Alert.alert(deleteTopicCopy.title, toDeleteTopicLine(topic), [
		{ text: "Keep it", style: "cancel" },
		{
			text: deleteTopicCopy.actionLabel,
			style: "destructive",
			onPress: () => {
				void sendDeleteTopic(topic.id)
					.then(onDeleted)
					.catch((error: unknown) =>
						showClientError(error instanceof Error ? error.message : deleteTopicCopy.failedLine),
					)
			},
		},
	])
}

/**
 * Follows or unfollows the Topic, and after a follow, explains the notifications a followed Topic can send.
 */
export async function toggleTopicSubscription(topic: TopicResponse): Promise<void> {
	await sendTopicSubscription(topic.id, !topic.isSubscribed)
	if (!topic.isSubscribed) {
		void offerPushPermission()
	}
}
