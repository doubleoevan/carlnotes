import { authClient } from "@carlnotes/client/authClient"
import { fetchTopicPostPageRead } from "@carlnotes/client/pageReadClient"
import { deleteTopicPost } from "@carlnotes/client/topicPostClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"
import { TopicPostPage as SharedTopicPostPage } from "@carlnotes/core/components/TopicPostPage"
import { useTopicPostView } from "@carlnotes/core/hooks/useTopicPostView"
import { toTopicPostLinkClickExtraCount } from "@carlnotes/core/lib/linkTopicPosts"
import {
	HOME_RANK_OPTION_LABELS,
	PROFILE_RANK_OPTION_LABELS,
	toTopicPostRankedItem,
} from "@carlnotes/core/lib/rankDialog"
import { toTopicPostDiscussionStatusRead } from "@carlnotes/core/lib/topicPostDiscussions"
import {
	isTopicPostFeaturable,
	isTopicPostUrlStale,
	TOPIC_POST_DELETE,
	TOPIC_POST_LABELS,
	toTopicPostDeleteDescription,
	toTopicPostEditableImage,
	toTopicPostImageReport,
	toTopicPostShare,
	toTopicPostTitle,
} from "@carlnotes/core/lib/topicPosts"
import { toCreatedTopicPost } from "@carlnotes/core/stores/createdTopicPostStore"
import { isOpenedLinkTopicPost, toOpenedTopicPost } from "@carlnotes/core/stores/openedTopicPostStore"
import { useRegisterChatTopicPost } from "@carlnotes/core/stores/topicPostChatStore"
import { useLocation, useMatch, useNavigate, useParams } from "@tanstack/react-router"
import { NotebookPen, Pencil, Trash2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import {
	ConfirmDialog,
	EditImageDialog,
	HomeTopicPostRankDialog,
	ProfileRankDialog,
	ShareTopic,
} from "@/components/common/pageDialogs"
import { ViewerCountLine } from "@/components/common/ViewerCountLine"
import { PageSkeleton } from "@/components/layout/PageSkeleton"
import { SocialSection } from "@/components/social/SocialSection"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "@/components/topicPost/TopicPostActionBar"
import {
	TOPIC_POST_COMMENT_THREAD_CLASS,
	TOPIC_POST_PAGE_ELEMENTS,
	TOPIC_POST_SKELETON_ELEMENTS,
} from "@/components/topicPost/topicPostPageElements"
import { useLoadInBrowser } from "@/hooks/useBrowserValue"
import { usePageTitle } from "@/hooks/usePageTitle"
import { PAGE_CLASS } from "@/lib/styleClasses"
import { type PageActionOption, useRegisterPageActions } from "@/stores/pageActionsStore"

/**
 * A Topic Post's own page at /topics/$topicId/$topicSlug/posts/$topicPostId/$postSlug. Its author's draft opens in
 * the editor.
 */
export function TopicPostPage() {
	const { topicPostId = "" } = useParams({ strict: false })

	// the Topic Post that the route loads on the server, null if the server read one the user may not read, or
	// undefined after a browser navigation
	const loadedTopicPost = useMatch({
		from: "/_layout/topics/$topicId_/$topicSlug_/posts/$topicPostId_/$postSlug",
		shouldThrow: false,
		select: (topicPostMatch) => topicPostMatch.loaderData?.topicPost,
	})

	// the Topic Post, undefined while loading and null if it is missing or the user may not read it, then whether its
	// author edits it, where null opens a draft in its editor, and the open dialogs. a draft that New post just created
	// shows at once
	const [topicPost, setTopicPost] = useState<TopicPostResponse | null | undefined>(() =>
		loadedTopicPost === undefined ? toCreatedTopicPost(topicPostId) : loadedTopicPost,
	)
	const [isEditing, setIsEditing] = useState<boolean | null>(null)
	const [isDeleteOpen, setIsDeleteOpen] = useState(false)
	const [isImageDialogOpen, setIsImageDialogOpen] = useState(false)
	const [isShareOpen, setIsShareOpen] = useState(false)

	// the count that the comment thread reports as it stands, for the details line
	const [commentCount, setCommentCount] = useState<number | null>(null)

	// the rank dialog that the actions menu opened: the home's, or the author's own profile's
	const [openRankDialog, setOpenRankDialog] = useState<TopicPostRankDialog | null>(null)

	// the number of the latest browser read. a publish or a newer read drops an older read's result
	const latestPageReadNumberRef = useRef(0)

	// load the page read in the browser unless the server already loaded this Topic Post, with the user state merged into
	// the shared copy. its kind is kept for its next loading state
	const loadTopicPost = useCallback((): void => {
		latestPageReadNumberRef.current += 1
		const pageReadNumber = latestPageReadNumberRef.current
		fetchTopicPostPageRead(topicPostId)
			.then((topicPostPageRead) => {
				if (pageReadNumber === latestPageReadNumberRef.current) {
					setTopicPost(toOpenedTopicPost(topicPostPageRead))
				}
			})
			.catch(() => {
				if (pageReadNumber === latestPageReadNumberRef.current) {
					setTopicPost(null)
				}
			})
	}, [topicPostId])
	useLoadInBrowser({ pageId: topicPostId, isLoadedOnServer: loadedTopicPost !== undefined, loadPage: loadTopicPost })
	usePageTitle(topicPost ? toTopicPostTitle(topicPost) : null)

	// the chat launcher opens the private chat of the Topic Post's topic, which asks about this Topic Post, while its
	// page shows
	useRegisterChatTopicPost(topicPost?.publishedAt ? topicPost : null)

	// keep the url on the Topic Post's current path, whose slug follows its title, once the url's Topic Post loads. a
	// url that already left for another page, while that page loads, is left alone
	const navigate = useNavigate()
	const pathname = useLocation({ select: (location) => location.pathname })
	useEffect(() => {
		if (topicPost && isTopicPostUrlStale({ pathname, topicPostId, topicPost })) {
			void navigate({ to: topicPost.path, replace: true })
		}
	}, [topicPost, topicPostId, pathname, navigate])

	// send the Topic Post page's view once per tab, once a published Topic Post has loaded
	useTopicPostView(topicPost?.publishedAt ? topicPost.id : null)

	// read the session, and register the actions menu
	const { data: session } = authClient().useSession()
	useRegisterTopicPostPageActions({
		topicPost,
		isAdminUser: isAdminRole(session?.user.role),
		onEdit: () => setIsEditing(true),
		onOpenRankDialog: setOpenRankDialog,
		onDelete: () => setIsDeleteOpen(true),
	})

	// the Topic Post's skeleton while it loads, or the line for a Topic Post that did not load
	if (topicPost === undefined) {
		return (
			<main className={PAGE_CLASS}>
				<PageSkeleton
					kind="topicPost"
					pageElements={TOPIC_POST_SKELETON_ELEMENTS}
					isLinkTopicPost={isOpenedLinkTopicPost(topicPostId)}
				/>
			</main>
		)
	}
	if (topicPost === null) {
		return (
			<main className={PAGE_CLASS}>
				<p className="text-muted-foreground mt-6 text-sm">{TOPIC_POST_LABELS.missing}</p>
			</main>
		)
	}

	// delete the Topic Post and its thread, then open its topic's page. a failed delete keeps the page
	const handleDelete = async (): Promise<void> => {
		if (await deleteTopicPost(topicPost.id)) {
			void navigate({ to: toTopicPath({ id: topicPost.topicId, name: topicPost.topicName }) })
		} else {
			toast.error(TOPIC_POST_LABELS.deleteError)
		}
	}
	return (
		<main className={PAGE_CLASS}>
			<SharedTopicPostPage
				topicPost={topicPost}
				isSignedIn={Boolean(session)}
				isEditing={isEditing}
				commentCount={commentCount}
				onPublished={(publishedTopicPost) => {
					latestPageReadNumberRef.current += 1
					setIsEditing(false)
					setTopicPost(publishedTopicPost)
				}}
				onEditDone={() => {
					setIsEditing(false)
					loadTopicPost()
				}}
				onChanged={loadTopicPost}
				readDiscussionStatus={toTopicPostDiscussionStatusRead(topicPost)}
				onEditImage={topicPost.canEditImage ? () => setIsImageDialogOpen(true) : undefined}
				actionBar={{
					elements: TOPIC_POST_ACTION_BAR_ELEMENTS,
					onShare: () => setIsShareOpen(true),
					onError: toast.error,
				}}
				elements={TOPIC_POST_PAGE_ELEMENTS}
			>
				{/* a published Topic Post's comment thread, whose first page came with the Topic Post */}
				{topicPost.publishedAt && (
					<div className={TOPIC_POST_COMMENT_THREAD_CLASS}>
						<SocialSection
							target={{ kind: "post", id: topicPost.id }}
							firstPage={topicPost.commentThread}
							isSignedIn={Boolean(session)}
							topicId={topicPost.topicId}
							isTopicOwner={topicPost.isTopicOwner}
							onCommentCountChange={setCommentCount}
						/>
					</div>
				)}
				{/* a published Topic Post's viewer count line with a link Topic Post's Link Clicks for its author, the page's
				    last line */}
				{topicPost.publishedAt && (
					<ViewerCountLine
						viewerCountPage={{ kind: "topicPost", id: topicPost.id, isPublic: topicPost.isTopicPublic }}
						savedViewerCount={topicPost.viewerCount}
						extraCount={toTopicPostLinkClickExtraCount(topicPost)}
					/>
				)}
			</SharedTopicPostPage>

			{/* the top row's share dialog, the topic's own with this Topic Post shared in the topic's place */}
			{isShareOpen && <ShareTopic {...toTopicPostShare(topicPost)} isDialog onClose={() => setIsShareOpen(false)} />}

			{/* the image dialog that a press on an editor's header image opens */}
			{isImageDialogOpen && (
				<EditImageDialog
					editableImage={toTopicPostEditableImage(topicPost)}
					onImageChanged={loadTopicPost}
					onClose={() => setIsImageDialogOpen(false)}
				/>
			)}

			{/* the actions menu's rank dialogs, each with this Topic Post offered a place: the admin's home
			    Topic Posts, and the author's own featured Topic Posts */}
			{openRankDialog === "rank" && (
				<HomeTopicPostRankDialog pageTopicPost={topicPost} onClose={() => setOpenRankDialog(null)} />
			)}
			{openRankDialog === "rank-profile" && (
				<ProfileRankDialog
					rankedNoun="posts"
					pageItem={toTopicPostRankedItem(topicPost)}
					onClose={() => setOpenRankDialog(null)}
				/>
			)}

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
		</main>
	)
}

// the rank dialogs that the actions menu opens: the home's featured Topic Posts, and the author's own profile's
type TopicPostRankDialog = "rank" | "rank-profile"

// a published Topic Post's rank options on a public topic: the home's for an admin and the profile's for the
// Topic Post's author, both under the notebook-pen icon
function toTopicPostRankOptions(
	topicPost: TopicPostResponse,
	isAdminUser: boolean,
	onOpenRankDialog: (topicPostRankDialog: TopicPostRankDialog) => void,
): PageActionOption[] {
	if (!isTopicPostFeaturable(topicPost)) {
		return []
	}
	return [
		...(isAdminUser
			? [{ label: HOME_RANK_OPTION_LABELS.posts, Icon: NotebookPen, onSelect: () => onOpenRankDialog("rank") }]
			: []),
		...(topicPost.isAuthor
			? [
					{
						label: PROFILE_RANK_OPTION_LABELS.posts,
						Icon: NotebookPen,
						onSelect: () => onOpenRankDialog("rank-profile"),
					},
				]
			: []),
	]
}

// the loaded Topic Post, whether the user is an admin, and the calls that open its editor, one of its rank dialogs,
// and its delete confirmation
type UseRegisterTopicPostPageActionsOptions = {
	topicPost: TopicPostResponse | null | undefined
	isAdminUser: boolean
	onEdit: () => void
	onOpenRankDialog: (topicPostRankDialog: TopicPostRankDialog) => void
	onDelete: () => void
}

// register the actions menu: Edit post for its author, Home posts for an admin and Featured posts for its author on a
// published Topic Post of a public topic, Delete post for whoever may delete it, and Report image on a published
// Topic Post
function useRegisterTopicPostPageActions({
	topicPost,
	isAdminUser,
	onEdit,
	onOpenRankDialog,
	onDelete,
}: UseRegisterTopicPostPageActionsOptions): void {
	const isPublished = Boolean(topicPost?.publishedAt)
	const options: PageActionOption[] = topicPost
		? [
				...(topicPost.isAuthor
					? [
							{
								label: TOPIC_POST_LABELS.edit,
								Icon: Pencil,
								onSelect: onEdit,
							},
						]
					: []),
				...toTopicPostRankOptions(topicPost, isAdminUser, onOpenRankDialog),
				...(topicPost.canDelete ? [{ label: TOPIC_POST_LABELS.delete, Icon: Trash2, onSelect: onDelete }] : []),
			]
		: []
	useRegisterPageActions(
		topicPost ? { page: "Post", options, report: isPublished ? toTopicPostImageReport(topicPost) : undefined } : null,
	)
}
