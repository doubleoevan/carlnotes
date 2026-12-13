import { authClient } from "@carlnotes/client/authClient"
import { startGithubInstallation } from "@carlnotes/client/inspectionClient"
import { toKeptTopicFeedKind, toShownCardSections, toShownTopicCards } from "@carlnotes/core/lib/searchResultKindCards"
import { isUserTopicFeedEmpty, toSectionTopicCount } from "@carlnotes/core/lib/topicFeed"
import { toTopicsPageSections } from "@carlnotes/core/lib/topicFeedLabels"
import { useNavigate } from "@tanstack/react-router"
import { Coffee } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Accordion } from "@/components/primitives/accordion"
import { toSignupNavigation } from "@/components/session/signupPrompts"
import { TagsAndNewTopicRow } from "@/components/topic/TagsAndNewTopicRow"
import { TopicFeedSkeleton } from "@/components/topic/TopicFeedSkeleton"
import { TopicSection } from "@/components/topic/TopicSection"
import { lazyDialog } from "@/lib/lazyDialog"
import { PAGE_CLASS } from "@/lib/styleClasses"
import { useTopicFeedReader } from "@/providers/TopicFeedProvider"
import { openNewTopicChat, useRegisterChatContext } from "@/stores/chatPanelStore"
import { useRegisterPageActions } from "@/stores/pageActionsStore"
import { useSearchBarResultKinds } from "@/stores/searchBarStore"

const { Dialog: NewInspectionDialog } = lazyDialog(
	async () => (await import("@/components/inspection/NewInspectionDialog")).NewInspectionDialog,
)
/**
 * Renders the Topics page, the public directory: the tag picker, the New Topic button, and the topic feed sections.
 */
export function TopicsPage() {
	const navigate = useNavigate()
	// whether a user is signed in or a visitor is browsing
	const { data: session } = authClient().useSession()
	const isSignedIn = Boolean(session)
	const [showInspection, setShowInspection] = useState(false)
	useEffect(() => {
		if (!isSignedIn) {
			return
		}
		const url = new URL(window.location.href)
		const action = url.searchParams.get("inspect")
		if (action !== "connected" && action !== "connect") {
			return
		}
		url.searchParams.delete("inspect")
		window.history.replaceState(window.history.state, "", url)
		if (action === "connect") {
			void startGithubInstallation()
				.then((link) => window.location.assign(link))
				.catch(() => toast.error("Couldn’t connect GitHub."))
		} else {
			setShowInspection(true)
		}
	}, [isSignedIn])
	// the shared feed state: the sections, the finding, resource, and tag filters, and the reheat
	const {
		topicFeed,
		findingFilter,
		sort,
		resourceKinds,
		tagFilters,
		setTagFilters,
		tagMatchMode,
		reheat,
		reheatKey,
		isReheating,
	} = useTopicFeedReader()
	// the section the user opened, or null while none has been opened and the default still applies
	const [openedSection, setOpenedSection] = useState<string | null>(null)
	// the kinds of topic the Filters menu keeps. the server filters the paged sections, and this page filters the rest
	const searchResultKinds = useSearchBarResultKinds()
	const topicKind = toKeptTopicFeedKind(searchResultKinds)
	const isEveryTopicKindKept = toShownCardSections(searchResultKinds).isTopicCardsShown && !topicKind
	// each section with the topics of the kept kinds. a section the filter leaves with no topic hides
	const shownSections = topicFeed
		? toTopicsPageSections(topicFeed.sections)
				.map((section) => ({ ...section, topics: toShownTopicCards(section.topics, searchResultKinds) }))
				.filter((section) => isEveryTopicKindKept || section.topics.length > 0)
		: []

	// the search bar's menu includes this page's reheat option, and leaves out New topic
	useRegisterPageActions({
		page: "Topics",
		options: [{ label: "Reheat", Icon: Coffee, onSelect: () => void reheat() }],
		hasNewTopicButton: true,
	})

	// the panel's page context. the new-topic chat opens by default for a user who owns and follows no topics
	const ownTopicCount = toSectionTopicCount(topicFeed, "yours")
	const followedTopicCount = toSectionTopicCount(topicFeed, "subscribed")
	useRegisterChatContext(
		isSignedIn && topicFeed
			? {
					topicId: null,
					teamId: null,
					name: "a new topic",
					joinTeam: null,
					isUserTopicFeedEmpty: isUserTopicFeedEmpty(topicFeed),
				}
			: null,
	)

	// the "Give Carl a topic" button opens the new-topic chat, and sends a visitor to sign up first
	const handleNewTopicChat = (): void => {
		if (isSignedIn) {
			openNewTopicChat()
		} else {
			navigate(toSignupNavigation("new-topic"))
		}
	}

	// the remount key changes on a reheat or any filter change so that the updated content animates in
	const resourceKindsKey = [...resourceKinds].sort().join()
	const tagFiltersKey = [...tagFilters].sort().join("|")
	const viewKey = [
		reheatKey,
		findingFilter,
		sort,
		resourceKindsKey,
		tagMatchMode,
		tagFiltersKey,
		topicKind,
		isEveryTopicKindKept,
		isSignedIn,
	].join("-")
	// the section that opens first
	const defaultOpenSection = toDefaultOpenSection(isSignedIn, ownTopicCount, followedTopicCount)
	const openSection = openedSection ?? defaultOpenSection
	return (
		<main className={PAGE_CLASS}>
			{showInspection && (
				<NewInspectionDialog
					onClose={() => setShowInspection(false)}
					onCreated={(topicId) => window.location.assign(`/topics/${topicId}`)}
				/>
			)}
			{/* the page's heading, for a screen reader */}
			<h1 className="sr-only">Topics</h1>
			{/* the Tags picker to the left and the New Topic button to the right */}
			<TagsAndNewTopicRow tags={tagFilters} onTagsChange={setTagFilters} />

			{/* the sections clear the New Topic button above them */}
			<div className="mt-4">
				{/* skeleton animation while loading and reheating */}
				{(topicFeed === null || isReheating) && <TopicFeedSkeleton />}

				{/*
				the topic sections with a viewKey prop so that any change replays the hydrate animation.
				opening one section closes the others. the collapsible prop lets the current open one close too.
				the first header drops its top padding. the first visible topic controls the gap below the open header
			*/}
				{topicFeed && !isReheating && (
					<Accordion
						key={viewKey}
						type="single"
						collapsible
						value={openSection}
						onValueChange={setOpenedSection}
						className="[&_[data-slot=accordion-trigger][data-state=open]]:pb-0 [&>*:first-child_[data-slot=accordion-trigger]]:pt-0"
					>
						{shownSections.map((section) => (
							<TopicSection key={section.key} section={section} onNewTopicChat={handleNewTopicChat} />
						))}
					</Accordion>
				)}
			</div>
		</main>
	)
}

// open popular topics for visitors and personal or followed topics for signed-in readers
function toDefaultOpenSection(
	isSignedIn: boolean,
	ownTopicCount: number | null,
	followedTopicCount: number | null,
): string {
	if (!isSignedIn) {
		return "popular"
	}
	return ownTopicCount === 0 && (followedTopicCount ?? 0) > 0 ? "subscribed" : "yours"
}
