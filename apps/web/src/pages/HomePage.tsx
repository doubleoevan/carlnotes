import { authClient } from "@carlnotes/client/authClient"
import { fetchHome, fetchYourTopicsPage } from "@carlnotes/client/homeClient"
import { isAdminRole } from "@carlnotes/contracts/enums"
import type {
	HomeResponse,
	PodcastEpisodeCard as PodcastEpisodeCardFields,
	YourTopicsPage,
} from "@carlnotes/contracts/home"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicPostCard as TopicPostCardFields } from "@carlnotes/contracts/topicPosts"
import type { TopicVideoDialogSurface } from "@carlnotes/contracts/visitAnalytics"
import type { ServerCardPages } from "@carlnotes/core/hooks/useServerPagedCards"
import { useUpdatesRecap } from "@carlnotes/core/hooks/useUpdatesRecap"
import type { CardSection } from "@carlnotes/core/lib/cardSections"
import {
	EMPTY_HOME,
	HOME_SECTION_VALUES,
	HOME_SECTIONS,
	HOW_IT_WORKS_STEPS,
	HOW_IT_WORKS_TITLE,
	toHomeNewestCardPages,
	toHomePageOptions,
	toYourTopicsCardPages,
} from "@carlnotes/core/lib/homeFaces"
import { HOME_RANK_OPTION_LABELS } from "@carlnotes/core/lib/rankDialog"
import {
	toShownCardSections,
	toShownTopicCards,
	toTopicFeedKindsQuery,
} from "@carlnotes/core/lib/searchResultKindCards"
import { useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { NotebookPen } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { AccordionSection } from "@/components/common/AccordionSection"
import { PagedCardsSection } from "@/components/common/CardsSection"
import { HomeTopicPostRankDialog } from "@/components/common/pageDialogs"
import { HomeHeadline } from "@/components/layout/HomeHeadline"
import { HomeSkeleton } from "@/components/layout/HomeSkeleton"
import { PodcastEpisodeCard } from "@/components/podcast/PodcastEpisodeCard"
import { Accordion } from "@/components/primitives/accordion"
import { TopicUpdatesList } from "@/components/social/TopicUpdatesList"
import { TopicCard } from "@/components/topic/TopicCard"
import { NewTopicButton, useNewTopicDialog } from "@/components/topic/TopicEditorChoiceDialog"
import { TopicPostCard } from "@/components/topicPost/TopicPostCard"
import { useHomeSessionKey } from "@/hooks/useHomeSessionKey"
import { useIsSignedInBeforeSession } from "@/hooks/useIsSignedInBeforeSession"
import { firstShownCardSection, isLeadingCard } from "@/lib/homeImagePriority"
import { HOME_ACCORDION_CLASS, PAGE_CLASS } from "@/lib/styleClasses"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { useTopicFeed } from "@/providers/TopicFeedProvider"
import { openNewTopicChat } from "@/stores/chatPanelStore"
import { useRegisterPageActions } from "@/stores/pageActionsStore"
import { useSearchBarResultKinds } from "@/stores/searchBarStore"

// the home route, whose loader holds a visitor's payload from the server
const homeRoute = getRouteApi("/_layout/")

// the three steps of how it works: one column until all three fit in one row, so no step sits alone
const HOW_IT_WORKS_GRID_CLASS = "grid grid-cols-1 gap-4 md:grid-cols-3"

/**
 * Renders the home page's two faces. A visitor sees the home topic, film, podcast, and post cards, how it works, and
 * sign in under the header's hero. A user sees the Brews News card, the home topic, film, podcast, and post cards, and
 * their own topics as cards.
 */
export function HomePage() {
	// whether a user is signed in or a visitor is browsing
	const { data: session, isPending: isSessionPending } = authClient().useSession()
	const isSignedIn = useIsSignedInBeforeSession()
	const userId = session?.user.id ?? null
	const face = isSignedIn ? "user" : "visitor"
	const homeKey = useHomeSessionKey(isSignedIn, userId)
	const { home, refetch } = useHomeRead(isSignedIn, isSessionPending, homeKey)
	const handleReloadHome = useCallback(() => {
		void refetch()
	}, [refetch])

	// the home view, reported once the face is known
	useEffect(() => {
		if (!isSessionPending) {
			captureVisitEvent("home_view", { face })
		}
	}, [isSessionPending, face])

	// the search bar's menu offers an admin the home's featured posts, and the New Topic button for a user
	const [isRankingTopicPosts, setIsRankingTopicPosts] = useState(false)
	useRegisterPageActions({
		page: "Home",
		options: isAdminRole(session?.user.role)
			? [{ label: HOME_RANK_OPTION_LABELS.posts, Icon: NotebookPen, onSelect: () => setIsRankingTopicPosts(true) }]
			: [],
		hasNewTopicButton: isSignedIn,
	})

	// the New Topic button beside the headline, which sends a visitor to sign up first, and the pages of the week's new
	// sections
	const { openNewTopicDialog, newTopicDialog } = useNewTopicDialog()
	const [openSections, setOpenSections] = useState(HOME_SECTION_VALUES)
	const newestCardPages = home ? toHomeNewestCardPages(home) : null

	// the kinds the search bar's Filters menu keeps, which pick the card sections and the home topic cards that show,
	// and the first section that shows a card
	const searchResultKinds = useSearchBarResultKinds()
	const { isTopicCardsShown, isPodcastEpisodeCardsShown, isTopicPostCardsShown } =
		toShownCardSections(searchResultKinds)
	const firstSection = firstShownCardSection({ home, openSections, isSignedIn, searchResultKinds })
	return (
		<main className={PAGE_CLASS}>
			{/* both faces open with the headline, the page's h1, beside the New Topic button. a visitor reads how it works
			    under it and a user reads their news, and a user's own topics follow the home topic, film, and podcast
			    cards */}
			<div className="flex items-center justify-between gap-3">
				<HomeHeadline />
				<NewTopicButton onNewTopic={openNewTopicDialog} />
			</div>
			{isSignedIn ? (
				<NewsSection
					firstPage={home?.homeTopicUpdates ?? home?.news ?? undefined}
					key={homeKey}
					userId={userId}
					homeKey={homeKey}
				/>
			) : (
				<HowItWorksSection />
			)}
			{/* the card sections in one accordion like the Topics page's, all open at first, or their loading state until a
			    user's read lands. the first header drops its top padding, so the gap under the news equals the gap over it */}
			{home ? (
				<Accordion
					type="multiple"
					value={openSections}
					onValueChange={setOpenSections}
					className={HOME_ACCORDION_CLASS}
				>
					<PagedCardsSection
						section={HOME_SECTIONS.homeTopics}
						rows={toShownTopicCards(home.homeTopics, searchResultKinds)}
						renderCard={(topic, index) => (
							<TopicCard
								topic={topic}
								priority={isLeadingCard(firstSection, HOME_SECTIONS.homeTopics.value, index)}
								onOpen={() => captureVisitEvent("home_card_open", { kind: "topic", id: topic.id })}
							/>
						)}
					/>
					{/* the home's and the newest films, right before the home's podcasts, each hidden while it has none or
					    while the Filters menu leaves out podcasts */}
					<HomePodcastEpisodesSection
						firstSection={firstSection}
						section={HOME_SECTIONS.homeTopicPodcastEpisodeVideos}
						podcastEpisodes={home.homeTopicPodcastEpisodeVideos ?? []}
						videoSurface="home-videos"
						isHidden={!isPodcastEpisodeCardsShown}
					/>
					<HomePodcastEpisodesSection
						firstSection={firstSection}
						section={HOME_SECTIONS.newestTopicPodcastEpisodeVideos}
						podcastEpisodes={home.newestTopicPodcastEpisodeVideos ?? []}
						serverPages={newestCardPages?.films}
						videoSurface="newest-videos"
						isHidden={!isPodcastEpisodeCardsShown}
					/>
					<HomePodcastEpisodesSection
						firstSection={firstSection}
						section={HOME_SECTIONS.homePodcastEpisodes}
						podcastEpisodes={home.homePodcastEpisodes}
						isHidden={!isPodcastEpisodeCardsShown}
					/>
					{/* the week's new podcasts, hidden while the week has none */}
					<HomePodcastEpisodesSection
						firstSection={firstSection}
						section={HOME_SECTIONS.newestPodcastEpisodes}
						podcastEpisodes={home.newestPodcastEpisodes}
						serverPages={newestCardPages?.podcastEpisodes}
						isHidden={!isPodcastEpisodeCardsShown}
					/>
					{/* the home's Topic Posts and then the week's new ones, each hidden while it has none or while the
					    Filters menu leaves out posts */}
					<HomeTopicPostsSection
						firstSection={firstSection}
						section={HOME_SECTIONS.homeTopicPosts}
						topicPosts={home.homeTopicPosts}
						isHidden={!isTopicPostCardsShown}
					/>
					<HomeTopicPostsSection
						firstSection={firstSection}
						section={HOME_SECTIONS.newestTopicPosts}
						topicPosts={home.newestTopicPosts ?? []}
						serverPages={newestCardPages?.topicPosts}
						isHidden={!isTopicPostCardsShown}
					/>
					{/* a user's own and followed topics, which the server pages, of the kinds the Filters menu keeps */}
					{isSignedIn && (
						<YourTopicsSection
							firstSection={firstSection}
							yourTopics={home.yourTopics ?? null}
							topicFeedKindsQuery={toTopicFeedKindsQuery(searchResultKinds)}
							isHidden={!isTopicCardsShown}
						/>
					)}
				</Accordion>
			) : (
				<HomeSkeleton />
			)}
			{/* an admin's list of the home's featured posts, with the ones they may still feature */}
			{isRankingTopicPosts && (
				<HomeTopicPostRankDialog onSaved={handleReloadHome} onClose={() => setIsRankingTopicPosts(false)} />
			)}
			{newTopicDialog}
		</main>
	)
}

// the home or new podcast episodes as cards, each reporting its open. with a `videoSurface`, they are film cards whose
// play button reports it. a section the server pages takes its pages, and any other section holds every card
function HomePodcastEpisodesSection({
	section,
	firstSection,
	podcastEpisodes,
	serverPages,
	videoSurface,
	isHidden,
}: {
	firstSection: string | undefined
	section: CardSection<PodcastEpisodeCardFields>
	podcastEpisodes: PodcastEpisodeCardFields[]
	serverPages?: ServerCardPages<PodcastEpisodeCardFields>
	videoSurface?: TopicVideoDialogSurface
	isHidden: boolean
}) {
	return (
		<PagedCardsSection
			section={section}
			rows={podcastEpisodes}
			serverPages={serverPages}
			isHidden={isHidden}
			renderCard={(podcastEpisodeCard, index) => (
				<PodcastEpisodeCard
					priority={isLeadingCard(firstSection, section.value, index)}
					podcastEpisodeCard={podcastEpisodeCard}
					variant={videoSurface ? "video" : "audio"}
					videoSurface={videoSurface}
					onOpen={() =>
						captureVisitEvent("home_card_open", {
							kind: "podcastEpisode",
							id: podcastEpisodeCard.podcastEpisode.id,
						})
					}
				/>
			)}
		/>
	)
}

// the home or new Topic Posts as cards, each reporting its open. a section the server pages takes its pages, and any
// other section holds every card
function HomeTopicPostsSection({
	section,
	firstSection,
	topicPosts,
	serverPages,
	isHidden,
}: {
	firstSection: string | undefined
	section: CardSection<TopicPostCardFields>
	topicPosts: TopicPostCardFields[]
	serverPages?: ServerCardPages<TopicPostCardFields>
	isHidden: boolean
}) {
	return (
		<PagedCardsSection
			section={section}
			rows={topicPosts}
			serverPages={serverPages}
			isHidden={isHidden}
			renderCard={(topicPost, index) => (
				<TopicPostCard
					priority={isLeadingCard(firstSection, section.value, index)}
					topicPost={topicPost}
					onOpen={() => captureVisitEvent("home_card_open", { kind: "topicPost", id: topicPost.id })}
				/>
			)}
		/>
	)
}

// how it works in three steps, which a visitor reads between the headline and the home topic and podcast cards
function HowItWorksSection() {
	return (
		<section aria-label={HOW_IT_WORKS_TITLE} className="mt-3">
			{/* the title at a section title's size, in the muted color */}
			<h2 className="font-display text-muted-foreground mb-3 text-xl">{HOW_IT_WORKS_TITLE}</h2>
			<ol className={HOW_IT_WORKS_GRID_CLASS}>
				{HOW_IT_WORKS_STEPS.map((step, index) => (
					<li key={step.title} className="bg-card border-separator shadow-raised rounded-lg border p-4">
						{/* the step's number beside its heading */}
						<span className="font-display flex items-baseline gap-2 text-lg">
							<span className="text-muted-foreground">{index + 1}</span>
							<span>{step.title}</span>
						</span>
						<span className="text-muted-foreground block text-sm">{step.text}</span>
					</li>
				))}
			</ol>
		</section>
	)
}

// a user's Brews News card under the headline: carl's recap for the day, then their news with its window picker
function NewsSection({
	firstPage,
	userId,
	homeKey,
}: {
	firstPage?: NonNullable<HomeResponse["homeTopicUpdates"]>
	userId: string | null
	homeKey: string
}) {
	const recap = useUpdatesRecap(homeKey)
	return (
		<div className="mt-3">
			<TopicUpdatesList
				firstPage={firstPage}
				sessionCacheKey={homeKey}
				profileUserId={null}
				userId={userId}
				recap={recap}
			/>
		</div>
	)
}

// a user's own topics as cards five to a page, or the New Topic button with no count for a user with none once the
// read lands. with topicFeedKindsQuery, the section reads only the pages of those kinds, and hides while the kinds have
// no topic. hidden keeps the cards mounted, so their page stays
function YourTopicsSection({
	yourTopics: homeYourTopics,
	topicFeedKindsQuery,
	firstSection,
	isHidden,
}: {
	firstSection: string | undefined
	yourTopics: YourTopicsPage | null
	topicFeedKindsQuery: string | undefined
	isHidden: boolean
}) {
	const { value, title } = HOME_SECTIONS.yourTopics
	const yourTopics = useYourTopicsOfKinds(homeYourTopics, topicFeedKindsQuery)
	if (
		!yourTopics ||
		(isHidden && yourTopics.totalCount === 0) ||
		(topicFeedKindsQuery && yourTopics.totalCount === 0)
	) {
		return null
	}
	if (yourTopics.totalCount === 0) {
		return (
			<AccordionSection value={value} title={title}>
				<NewTopicButton onNewTopic={openNewTopicChat} />
			</AccordionSection>
		)
	}
	return (
		<PagedCardsSection
			section={HOME_SECTIONS.yourTopics}
			rows={yourTopics.topics}
			serverPages={toYourTopicsCardPages(yourTopics, topicFeedKindsQuery)}
			isHidden={isHidden}
			renderCard={(topic, index) => <TopicCard topic={topic} priority={isLeadingCard(firstSection, value, index)} />}
		/>
	)
}

// the first page of a user's topics of the kept kinds, read apart from the home. until that read lands, the home's
// first page shows without the cards of other kinds
function useYourTopicsOfKinds(
	homeYourTopics: YourTopicsPage | null,
	topicFeedKindsQuery: string | undefined,
): YourTopicsPage | null {
	const { data } = useQuery({
		queryKey: ["your-topics", topicFeedKindsQuery, "first-page"],
		queryFn: () => fetchYourTopicsPage(0, topicFeedKindsQuery),
		enabled: Boolean(topicFeedKindsQuery && homeYourTopics),
	})
	if (!topicFeedKindsQuery || !homeYourTopics) {
		return homeYourTopics
	}
	// the home's first page of the kept kinds, until the read of those kinds lands
	const keptTopicFeedKinds = topicFeedKindsQuery.split(",")
	const shownTopics = homeYourTopics.topics.filter((topic) =>
		keptTopicFeedKinds.includes(toTopicKindDefinition(topic).topicFeedKind),
	)
	return data ?? { topics: shownTopics, totalCount: shownTopics.length }
}

// A signed-in read can start while the session resolves under the same query key.
function useHomeRead(isSignedIn: boolean, isSessionPending: boolean, homeKey: string) {
	const serverHome = homeRoute.useLoaderData()
	const homeSearch = homeRoute.useSearch()
	const [homePageOptions] = useState(() => toHomePageOptions(homeSearch))
	const { reheatKey } = useTopicFeed()
	const lastReheat = useRef(reheatKey)

	// Keep requests issued before the session arrives in the same query. A different account gets a fresh key.
	const { data, isError, refetch } = useQuery({
		queryKey: ["home", homeKey, homePageOptions],
		queryFn: ({ signal }) => fetchHome(homePageOptions, signal),
		initialData: !isSignedIn && !reheatKey ? (serverHome ?? undefined) : undefined,
		enabled: isSignedIn || !isSessionPending,
		staleTime: Infinity,
		retry: false,
	})
	useEffect(() => {
		if (lastReheat.current !== reheatKey) {
			lastReheat.current = reheatKey
			void refetch()
		}
	}, [reheatKey, refetch])
	const home = data ?? (isError ? EMPTY_HOME : null)
	return { home, refetch }
}
