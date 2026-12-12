import { showClientError } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { fetchTopicPostPageRead } from "@carlnotes/client/pageReadClient"
import { deleteTopicPost } from "@carlnotes/client/topicPostClient"
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"
import { TopicPostPage as SharedTopicPostPage } from "@carlnotes/core/components/TopicPostPage"
import { useTopicPostView } from "@carlnotes/core/hooks/useTopicPostView"
import { toTopicPostLinkClickExtraCount } from "@carlnotes/core/lib/linkTopicPosts"
import { toTopicPostRankedItem } from "@carlnotes/core/lib/rankDialog"
import { toTopicPostDiscussionStatusRead } from "@carlnotes/core/lib/topicPostDiscussions"
import {
	isTopicPostEditorShown,
	TOPIC_POST_DELETE,
	TOPIC_POST_LABELS,
	type TopicPostBodyImageReport,
	toTopicPostBodyImageReports,
	toTopicPostDeleteDescription,
	toTopicPostEditableImage,
	toTopicPostImageReport,
	toTopicPostShare,
} from "@carlnotes/core/lib/topicPosts"
import { toCreatedTopicPost } from "@carlnotes/core/stores/createdTopicPostStore"
import { isOpenedLinkTopicPost, toOpenedTopicPost } from "@carlnotes/core/stores/openedTopicPostStore"
import { registerChatTopicPost, useRegisterChatTopicPost } from "@carlnotes/core/stores/topicPostChatStore"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { router, useFocusEffect, useLocalSearchParams, usePathname } from "expo-router"
import { useCallback, useState } from "react"
import { View } from "react-native"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { LoadFailedNotice } from "@/components/common/LoadFailedNotice"
import { ProfileRankDialog } from "@/components/common/RankDialog"
import { ReportIssueDialog } from "@/components/common/ReportIssueDialog"
import { ViewerCountLine } from "@/components/common/ViewerCountLine"
import { PageScreen } from "@/components/layout/PageScreen"
import { PageSkeleton } from "@/components/layout/PageSkeleton"
import { NoteEditorScreen } from "@/components/note/NoteEditorScreen"
import { Text } from "@/components/primitives/text"
import { ShareTopicSheet } from "@/components/share/ShareTopic"
import { SocialSection } from "@/components/social/SocialSection"
import { EditImageDialog } from "@/components/topic/EditImageDialog"
import { useIsScreenActive } from "@/hooks/useIsScreenActive"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "./TopicPostActionBar"
import { toTopicPostPageActionOptions } from "./topicPostPageActions"
import { TOPIC_POST_PAGE_ELEMENTS, TOPIC_POST_SKELETON_ELEMENTS } from "./topicPostPageElements"

/**
 * Shows a Topic Post with its comment thread, or its author's editor with Done.
 */
export function TopicPostScreen() {
	// scope the Topic Post to its account and route identity
	const { topicPostId } = useLocalSearchParams<{ topicPostId: string }>()
	const { data: session } = authClient().useSession()
	const queryClient = useQueryClient()
	const queryKey = ["topic-post", session?.user.id ?? null, topicPostId]
	const query = useQuery({
		queryKey,
		queryFn: async () => {
			// the page read with the user state merged into the shared copy, which replaces a draft New post just created.
			// its kind is kept for its next loading state
			return toOpenedTopicPost(await fetchTopicPostPageRead(topicPostId))
		},
		// a draft that New post just created shows at once
		placeholderData: () => toCreatedTopicPost(topicPostId),
		gcTime: 0,
		staleTime: 0,
		retry: false,
	})
	const { refetch } = query
	// whether the author edits the Topic Post, where null opens a draft in its editor, and the open dialogs
	const [isEditing, setIsEditing] = useState<boolean | null>(null)
	const [isDeleteOpen, setIsDeleteOpen] = useState(false)
	const [isImageDialogOpen, setIsImageDialogOpen] = useState(false)
	const [isShareOpen, setIsShareOpen] = useState(false)
	const [isProfileRankDialogOpen, setIsProfileRankDialogOpen] = useState(false)
	const [openBodyImageReport, setOpenBodyImageReport] = useState<TopicPostBodyImageReport | null>(null)

	// the count that the comment thread reports as it stands, for the details line
	const [commentCount, setCommentCount] = useState<number | null>(null)

	// the discussion's poll runs only while the screen is focused and the app is active
	const isScreenActive = useIsScreenActive()

	// read the Topic Post again as the screen takes focus, except over an open editor, whose draft a read would
	// replace
	const topicPost = query.data

	// the chat launcher opens the private chat of the Topic Post's topic, which asks about this Topic Post, on its
	// screen
	const publishedTopicPost = topicPost?.publishedAt ? topicPost : null
	useRegisterChatTopicPost(publishedTopicPost)

	// name the Topic Post again each time its screen takes focus. another Topic Post's screen that closed above it
	// named none
	const { id: chatTopicPostId, title: chatTopicPostTitle, path: chatTopicPostPath } = publishedTopicPost ?? {}
	const chatTopicPostTopicId = publishedTopicPost?.topicId
	useFocusEffect(
		useCallback(() => {
			if (chatTopicPostId && chatTopicPostTitle !== undefined && chatTopicPostPath && chatTopicPostTopicId) {
				registerChatTopicPost({
					id: chatTopicPostId,
					title: chatTopicPostTitle,
					path: chatTopicPostPath,
					topicId: chatTopicPostTopicId,
				})
			}
		}, [chatTopicPostId, chatTopicPostTitle, chatTopicPostPath, chatTopicPostTopicId]),
	)
	// send a published Topic Post's view once per app runtime
	useTopicPostView(publishedTopicPost?.id)

	const isEditorShown = Boolean(topicPost && isTopicPostEditorShown(topicPost, isEditing))
	useFocusEffect(
		useCallback(() => {
			if (!isEditorShown) {
				void refetch()
			}
		}, [refetch, isEditorShown]),
	)

	// the Topic Post's skeleton while it loads, the retryable error, or the line for a Topic Post that did not load
	if (!topicPost) {
		return (
			<PageScreen title="Post" contentClassName="mt-0 gap-4" header={<View />}>
				{query.isPending && (
					<PageSkeleton
						kind="topicPost"
						pageElements={TOPIC_POST_SKELETON_ELEMENTS}
						isLinkTopicPost={isOpenedLinkTopicPost(topicPostId)}
					/>
				)}
				{query.isError && (
					<LoadFailedNotice
						className="py-4"
						message={TOPIC_POST_LABELS.loadError}
						retryLabel="Retry post"
						onRetry={() => void refetch()}
					/>
				)}
				{topicPost === null && <Text className="mt-6 text-sm text-muted-foreground">{TOPIC_POST_LABELS.missing}</Text>}
			</PageScreen>
		)
	}

	// the shared page, which shows the editor or the Topic Post
	const topicPostPage = (
		<SharedTopicPostPage
			key={`${session?.user.id ?? "visitor"}/${topicPost.id}`}
			topicPost={topicPost}
			isSignedIn={Boolean(session)}
			isEditing={isEditing}
			commentCount={commentCount}
			onPublished={(publishedTopicPost) => {
				// close the editor, and cancel a read still loading so it never replaces the published Topic Post
				setIsEditing(false)
				void queryClient.cancelQueries({ queryKey }).then(() => queryClient.setQueryData(queryKey, publishedTopicPost))
			}}
			onEditDone={() => {
				setIsEditing(false)
				void refetch()
			}}
			onChanged={() => void refetch()}
			readDiscussionStatus={toTopicPostDiscussionStatusRead(topicPost, isScreenActive)}
			onEditImage={topicPost.canEditImage ? () => setIsImageDialogOpen(true) : undefined}
			actionBar={{
				elements: TOPIC_POST_ACTION_BAR_ELEMENTS,
				onShare: () => setIsShareOpen(true),
				onError: showClientError,
			}}
			elements={TOPIC_POST_PAGE_ELEMENTS}
		>
			{/* a published Topic Post's comment thread, whose first page came with the Topic Post */}
			<TopicPostCommentThread
				topicPost={topicPost}
				isSignedIn={Boolean(session)}
				onCommentCountChange={setCommentCount}
			/>
			{/* the visitors, with a link Topic Post's Link Clicks for its author, on the page's last line */}
			<TopicPostVisitorsLine topicPost={topicPost} />
		</SharedTopicPostPage>
	)
	if (isEditorShown) {
		return <NoteEditorScreen contentClassName="px-4 pt-4">{topicPostPage}</NoteEditorScreen>
	}

	// the actions menu, whose options open the editor, the rank sheet, the delete confirmation, and
	// each body image's report
	const options = toTopicPostPageActionOptions({
		topicPost,
		bodyImageReports: toTopicPostBodyImageReports(topicPost, Boolean(session)),
		onEdit: () => setIsEditing(true),
		onRankProfile: () => setIsProfileRankDialogOpen(true),
		onDelete: () => setIsDeleteOpen(true),
		onReportBodyImage: setOpenBodyImageReport,
	})

	// delete the Topic Post and its thread, then open its topic's screen. a failed delete keeps the screen
	const handleDelete = async (): Promise<void> => {
		if (await deleteTopicPost(topicPost.id)) {
			router.replace(`/topics/${topicPost.topicId}`)
		} else {
			showClientError(TOPIC_POST_LABELS.deleteError)
		}
	}
	return (
		<PageScreen
			title="Post"
			onRefresh={() => void refetch()}
			options={options}
			report={toTopicPostImageReport(topicPost)}
			header={<View />}
			contentClassName="mt-0 gap-2"
		>
			{topicPostPage}
			{/* the top row's share sheet, the topic's own with this Topic Post shared in the topic's place */}
			{isShareOpen && <ShareTopicSheet {...toTopicPostShare(topicPost)} onClose={() => setIsShareOpen(false)} />}
			{/* the image sheet that a press on an editor's header image opens */}
			{isImageDialogOpen && (
				<EditImageDialog
					editableImage={toTopicPostEditableImage(topicPost)}
					onImageChanged={() => void refetch()}
					onClose={() => setIsImageDialogOpen(false)}
				/>
			)}
			{/* the author's own featured Topic Posts, with this Topic Post offered a place */}
			{isProfileRankDialogOpen && (
				<ProfileRankDialog
					rankedNoun="posts"
					pageItem={toTopicPostRankedItem(topicPost)}
					onClose={() => setIsProfileRankDialogOpen(false)}
				/>
			)}
			{/* a body image's report, which reads the Topic Post again as it closes */}
			<TopicPostBodyImageReportSheet
				report={openBodyImageReport}
				onClose={() => {
					setOpenBodyImageReport(null)
					void refetch()
				}}
			/>
			{/* the confirmation of the actions menu's delete */}
			{isDeleteOpen && (
				<ConfirmDialog
					title={TOPIC_POST_DELETE.title}
					confirmLabel={TOPIC_POST_DELETE.confirmLabel}
					cancelLabel={TOPIC_POST_DELETE.cancelLabel}
					onConfirm={handleDelete}
					onClose={() => setIsDeleteOpen(false)}
				>
					{toTopicPostDeleteDescription(topicPost.title)}
				</ConfirmDialog>
			)}
		</PageScreen>
	)
}

// the report sheet of the body image the actions menu chose
function TopicPostBodyImageReportSheet({
	report,
	onClose,
}: {
	report: TopicPostBodyImageReport | null
	onClose: () => void
}) {
	if (!report) {
		return null
	}
	return (
		<ReportIssueDialog
			subjectKind={report.subjectKind}
			subjectId={report.subjectId}
			subjectLabel={report.subjectLabel}
			onClose={onClose}
		/>
	)
}

// a published Topic Post's comment thread, whose first page came with the Topic Post. a draft has none
function TopicPostCommentThread({
	topicPost,
	isSignedIn,
	onCommentCountChange,
}: {
	topicPost: TopicPostResponse
	isSignedIn: boolean
	onCommentCountChange: (commentCount: number | null) => void
}) {
	if (!topicPost.publishedAt) {
		return null
	}
	return (
		<SocialSection
			target={{ kind: "post", id: topicPost.id }}
			firstPage={topicPost.commentThread}
			isSignedIn={isSignedIn}
			topicId={topicPost.topicId}
			isTopicOwner={topicPost.isTopicOwner}
			onCommentCountChange={onCommentCountChange}
		/>
	)
}

// a published Topic Post's Visitors line with a link Topic Post's Link Clicks for its author, read while the Topic
// Post's screen is the active route. a draft has none
function TopicPostVisitorsLine({ topicPost }: { topicPost: TopicPostResponse }) {
	const pathname = usePathname()
	if (!topicPost.publishedAt) {
		return null
	}
	return (
		<ViewerCountLine
			viewerCountPage={{ kind: "topicPost", id: topicPost.id, isPublic: topicPost.isTopicPublic }}
			savedViewerCount={topicPost.viewerCount}
			extraCount={toTopicPostLinkClickExtraCount(topicPost)}
			isActiveRoute={pathname === `/topics/${topicPost.topicId}/posts/${topicPost.id}`}
		/>
	)
}
