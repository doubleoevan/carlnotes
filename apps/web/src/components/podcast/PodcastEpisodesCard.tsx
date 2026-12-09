import { authClient } from "@carlnotes/client/authClient"
import { fetchSeasonPodcastEpisodes } from "@carlnotes/client/podcastEpisodeClient"
import type { SeasonPodcastEpisodes } from "@carlnotes/contracts/podcast"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	PODCAST_EPISODE_SEASON_KEY,
	type PodcastEpisodesCardElements,
	PodcastEpisodesCard as SharedPodcastEpisodesCard,
	toShownPodcastEpisodeId,
	toShownPodcastSeason,
} from "@carlnotes/core/components/PodcastEpisodesCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { useQuery } from "@tanstack/react-query"
import { useMatch } from "@tanstack/react-router"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Pagination } from "@/components/common/Pagination"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { useSearchParams } from "@/hooks/useSearchParams"
import { toRenderedRows } from "@/lib/renderedRows"
import { RESOURCE_LIST_CARD_CLASS } from "@/lib/styleClasses"
import { usePodcastEpisodePlayer } from "@/stores/podcastEpisodePlayerStore"
import { PodcastEpisodeRow } from "./PodcastEpisodeRow"
import { RemovePodcastEpisodeDialog } from "./RemovePodcastEpisodeDialog"

// retain browser loading, SSR links, and no-JavaScript rows around the shared list composition
const EMPTY_SEASON_PODCAST_EPISODES: SeasonPodcastEpisodes = { podcastEpisodes: [] }
const elements: PodcastEpisodesCardElements = {
	// the title is long, so its count shows only where a wide screen leaves it room
	Section: ({ title, countLabel, children }) => (
		<CollapsibleSection
			value="episodes"
			title={title}
			countLabel={countLabel}
			isCountHiddenOnNarrowScreens
			hasStackedClosedDivider
		>
			{children}
		</CollapsibleSection>
	),
	Card: ({ children }) => <div className={cn(RESOURCE_LIST_CARD_CLASS, "p-1")}>{children}</div>,
	Tabs: ({ children }) => (
		<nav aria-label="Seasons" className="flex gap-1 px-2">
			{children}
		</nav>
	),
	Tab: ({ season, topicPath, search, className, isSelected, onPress }) => (
		<AnchorLink
			href={`${topicPath}${search}`}
			onClick={onPress}
			replace
			resetScroll={false}
			aria-current={isSelected ? "page" : undefined}
			className={className}
		>
			{season}
		</AnchorLink>
	),
	Loading: () => <CoffeeLoading className="min-h-80 text-base sm:min-h-70" />,
	List: ({ children, label, isLoading }) => (
		<ol aria-label={label} className={cn(isLoading && "hidden")}>
			{children}
		</ol>
	),
	Failure: ({ onRetry }) => (
		<button type="button" onClick={onRetry}>
			Retry episodes
		</button>
	),
	Row: PodcastEpisodeRow,
	Pagination: ({ label, ...props }) => <Pagination ariaLabel={label} {...props} />,
	Remove: RemovePodcastEpisodeDialog,
}

// Coffee Break podcast episodes, and the reload after a removal
type PodcastEpisodesCardProps = { topic: TopicResponse; onPodcastEpisodeRemoved: () => Promise<void> }

/**
 * Adapts shared season cards to browser routing and server-provided season data as Coffee Break podcast episodes, with
 * removal for a permitted user.
 */
export function PodcastEpisodesCard({ topic, onPodcastEpisodeRemoved }: PodcastEpisodesCardProps) {
	// retain loaded, linked, and latest selection and the browser's existing season loader
	const { podcastEpisode } = usePodcastEpisodePlayer()
	const searchParams = useSearchParams()
	const shownSeason = toShownPodcastSeason(topic.podcast?.seasons ?? [], searchParams.get(PODCAST_EPISODE_SEASON_KEY))
	const { seasonPodcastEpisodes, isSeasonLoading, hasSeasonError, loadSeasonPodcastEpisodes } =
		useSeasonPodcastEpisodes({
			topic,
			shownSeason,
		})
	return (
		<SharedPodcastEpisodesCard
			topic={topic}
			shownSeason={shownSeason}
			episodes={seasonPodcastEpisodes.podcastEpisodes}
			totalCount={seasonPodcastEpisodes.totalCount}
			isLoading={isSeasonLoading}
			isError={hasSeasonError}
			search={searchParams.toString()}
			selectedEpisodeId={toShownPodcastEpisodeId({
				topic,
				loadedPodcastEpisode: podcastEpisode,
				linkedPodcastEpisodeId: searchParams.get("episode"),
			})}
			onOpenSeason={() => {}}
			onReload={loadSeasonPodcastEpisodes}
			onRemoved={onPodcastEpisodeRemoved}
			renderRows={toRenderedRows}
			elements={elements}
		/>
	)
}

// the topic and the season shown
type UseSeasonPodcastEpisodesOptions = { topic: TopicResponse; shownSeason: number | undefined }

// the shown season's podcast episodes, whether an older season is loading,
// and the call that loads an older season again. the latest season's episodes arrive with the topic page
function useSeasonPodcastEpisodes({ topic, shownSeason }: UseSeasonPodcastEpisodesOptions): {
	seasonPodcastEpisodes: SeasonPodcastEpisodes
	isSeasonLoading: boolean
	hasSeasonError: boolean
	loadSeasonPodcastEpisodes: () => Promise<void>
} {
	// the season that the server fetched for a url that names a season
	const loadedSeason = useMatch({
		from: "/_layout/topics/$topicId_/$topicSlug",
		shouldThrow: false,
		select: (topicMatch) => topicMatch.loaderData?.fetchedSeason,
	})

	// cancel the season request when the user switches tabs
	const { data: session } = authClient().useSession()
	const isOlderSeason = shownSeason !== undefined && shownSeason !== topic.podcast?.seasons[0]
	const query = useQuery({
		queryKey: ["podcast-season", session?.user.id, topic.id, shownSeason],
		enabled: isOlderSeason,
		initialData:
			isOlderSeason && loadedSeason?.season === shownSeason ? loadedSeason?.seasonPodcastEpisodes : undefined,
		queryFn: ({ signal }) =>
			fetchSeasonPodcastEpisodes({ topicId: topic.id, season: shownSeason ?? 0, signal, shouldThrowOnError: true }),
		gcTime: 0,
		// reuse the season supplied by the route until a refresh or retry
		refetchOnMount: false,
		retry: false,
	})
	return {
		seasonPodcastEpisodes:
			(isOlderSeason ? query.data : topic.podcast?.latestSeasonPodcastEpisodes) ?? EMPTY_SEASON_PODCAST_EPISODES,
		isSeasonLoading: isOlderSeason && query.isPending,
		hasSeasonError: isOlderSeason && query.isError,
		loadSeasonPodcastEpisodes: async () => {
			if (isOlderSeason) {
				await query.refetch()
			}
		},
	}
}
