import { fetchSeasonPodcastEpisodes } from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { isPublishedPodcastEpisode } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodePath, toTopicPath } from "@carlnotes/contracts/seo"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentType, type ReactNode, useContext, useRef, useState } from "react"
import { toTopicLoadedPodcastEpisode } from "../hooks/useShownPodcastEpisode"
import { toSectionCountLabel } from "../lib/labels"
import { toTabClassName } from "../lib/tabClasses"
import { PodcastEpisodeRemovalContext } from "./PodcastEpisodeRemovalProvider"
import type { PodcastEpisodeRowProps } from "./PodcastEpisodeRow"

// the url query key that names an older season of Coffee Break podcast episodes
export const PODCAST_EPISODE_SEASON_KEY = "season"

// keep browser links and server-rendered overflow in the adapters
export type PodcastEpisodesCardElements = {
	Section: ComponentType<{ title: string; countLabel?: string; children: ReactNode }>
	Card: ComponentType<{ children: ReactNode }>
	Tabs: ComponentType<{ children: ReactNode }>
	Tab: ComponentType<{
		season: number
		topicPath: string
		search: string
		className: string
		isSelected: boolean
		onPress: () => void
	}>
	Loading: ComponentType
	List: ComponentType<{ children: ReactNode; label: string; isLoading: boolean }>
	Row: ComponentType<PodcastEpisodeRowProps>
	Pagination: ComponentType<{
		label: string
		pageNumber: number
		pageCount: number
		onOpenPage: (page: number) => void
	}>
	Remove: ComponentType<{
		podcastEpisode: PodcastEpisode
		onClose: () => void
		onPodcastEpisodeRemoved: () => Promise<void>
	}>
	Failure?: ComponentType<{ onRetry: () => void }>
	Empty?: ComponentType
}
type RenderedEpisode = { row: PodcastEpisode; className: string }
type RenderEpisodeRows = (
	episodes: PodcastEpisode[],
	options: { pageNumber: number; pageSize: number },
) => RenderedEpisode[]

/**
 * Composes season tabs, five-row pages, selected playback, and permitted episode removal for both apps.
 */
export function PodcastEpisodesCard({
	topic,
	shownSeason,
	episodes,
	totalCount,
	isLoading,
	isError = false,
	search,
	selectedEpisodeId,
	onOpenSeason,
	onReload,
	onRemoved,
	renderRows = toPageRows,
	elements: { Section, Card, Tabs, Tab, Loading, List, Row, Pagination, Remove, Failure, Empty },
}: {
	topic: TopicResponse
	shownSeason: number | undefined
	episodes: PodcastEpisode[]
	totalCount?: number
	isLoading: boolean
	isError?: boolean
	search: string
	selectedEpisodeId: string | null | undefined
	onOpenSeason: (season: number) => void
	onReload: () => Promise<void>
	onRemoved: () => Promise<void>
	renderRows?: RenderEpisodeRows
	elements: PodcastEpisodesCardElements
}) {
	// Tie each page to the response that supplied the season and discard late reads.
	const [episodesToRemove, setEpisodesToRemove] = useState<PodcastEpisode[]>([])
	const { hiddenEpisodeIds } = useContext(PodcastEpisodeRemovalContext)
	const seasons = topic.podcast?.seasons ?? []
	const initialEpisodeCount =
		totalCount ??
		(shownSeason === seasons[0] ? topic.podcast?.episodeCounts?.latestSeasonEpisodeCount : undefined) ??
		episodes.length
	const episodePage = usePodcastEpisodePage(topic.id, shownSeason, episodes, initialEpisodeCount)
	const isEpisodePageLoading = isLoading || episodePage.isPending
	const visibleEpisodes = episodePage.episodes.filter((episode) => !hiddenEpisodeIds.has(episode.id))
	const episodeCount = episodePage.totalCount - (episodePage.episodes.length - visibleEpisodes.length)
	const pageCount = Math.ceil(episodeCount / 5)
	const pageNumber = episodePage.pageNumber
	const rows = renderRows(visibleEpisodes, { pageNumber: episodePage.localPageNumber, pageSize: 5 })
	if (shownSeason === undefined || !seasons.length) {
		return null
	}
	return (
		<Section
			title={`${toTopicKindDefinition(topic).podcastName} episodes`}
			countLabel={toSectionCountLabel(episodeCount, "episode")}
		>
			<Card>
				<Tabs>
					{seasons.map((season) => (
						<Tab
							key={season}
							season={season}
							topicPath={toTopicPath(topic)}
							search={toSeasonSearch({ search, season, latestSeason: seasons[0] })}
							isSelected={season === shownSeason}
							onPress={() => onOpenSeason(season)}
							className={toTabClassName(season === shownSeason)}
						/>
					))}
				</Tabs>
				{isEpisodePageLoading && <Loading />}
				{(isError || episodePage.failedPageNumber > 0) && Failure && (
					<Failure
						onRetry={
							episodePage.failedPageNumber
								? () => void episodePage.openEpisodePage(episodePage.failedPageNumber)
								: () => void onReload()
						}
					/>
				)}
				{!isEpisodePageLoading && !isError && !rows.length && Empty && <Empty />}
				<List label={`Season ${shownSeason} episodes`} isLoading={isEpisodePageLoading}>
					{rows.map(({ row: episode, className }) => (
						<Row
							key={episode.id}
							podcastEpisode={episode}
							className={className}
							isLatestPodcastEpisode={episode.id === topic.latestPodcastEpisode?.id}
							isPlayButtonMuted={episode.id !== selectedEpisodeId}
							podcastEpisodePath={isPublishedPodcastEpisode(episode) ? toPodcastEpisodePath(topic, episode) : null}
							onRemovePodcastEpisode={
								topic.podcast?.canRemovePodcastEpisodes
									? () =>
											setEpisodesToRemove((current) =>
												current.some((row) => row.id === episode.id) ? current : [...current, episode],
											)
									: undefined
							}
						/>
					))}
				</List>
			</Card>
			{pageCount > 1 && (
				<Pagination
					label={`Season ${shownSeason} episode pages`}
					pageNumber={pageNumber}
					pageCount={pageCount}
					onOpenPage={episodePage.openEpisodePage}
				/>
			)}
			{episodesToRemove.map((episode) => (
				<Remove
					key={episode.id}
					podcastEpisode={episode}
					onClose={() => setEpisodesToRemove((current) => current.filter((row) => row.id !== episode.id))}
					onPodcastEpisodeRemoved={async () => {
						// reconcile the parent payload before reloading an older season
						episodePage.resetEpisodePage()
						await onRemoved()
						await onReload()
					}}
				/>
			))}
		</Section>
	)
}

/**
 * Selects a linkedPodcastEpisodeId season only if it belongs to this Topic.
 */
export function toShownPodcastSeason(seasons: number[], linkedSeason: string | null | undefined): number | undefined {
	const season = Number(linkedSeason)
	return seasons.includes(season) ? season : seasons[0]
}

/**
 * Selects this Topic's loaded episode before its linked or latest episode.
 */
export function toShownPodcastEpisodeId({
	topic,
	loadedPodcastEpisode,
	linkedPodcastEpisodeId,
}: ToShownPodcastEpisodeIdOptions): string | null | undefined {
	return (
		toTopicLoadedPodcastEpisode(topic.id, loadedPodcastEpisode)?.id ??
		linkedPodcastEpisodeId ??
		topic.latestPodcastEpisode?.id
	)
}

type ToShownPodcastEpisodeIdOptions = {
	topic: TopicResponse
	loadedPodcastEpisode: PodcastEpisode | null
	linkedPodcastEpisodeId: string | null | undefined
}
type ToSeasonSearchOptions = { search: string; season: number; latestSeason: number | undefined }

// preserve unrelated query parameters when selecting an older season
function toSeasonSearch({ search, season, latestSeason }: ToSeasonSearchOptions): string {
	const params = new URLSearchParams(search)
	params.delete(PODCAST_EPISODE_SEASON_KEY)
	if (season !== latestSeason) {
		params.set(PODCAST_EPISODE_SEASON_KEY, String(season))
	}
	return `?${params}`
}

// the browser replaces this slice with its no-JavaScript row selection
const toPageRows: RenderEpisodeRows = (episodes, { pageNumber, pageSize }) =>
	episodes
		.slice((pageNumber - 1) * pageSize, pageNumber * pageSize)
		.map((row, index) => ({ row, className: index ? "border-t border-dashed border-separator-strong" : "" }))

// keep the current episode page on failure and ignore superseded requests
function usePodcastEpisodePage(
	topicId: string,
	season: number | undefined,
	firstPageEpisodes: PodcastEpisode[],
	initialEpisodeCount: number,
) {
	const latestRequestId = useRef(0)
	type PodcastEpisodePageState = {
		firstPageEpisodes: PodcastEpisode[]
		initialEpisodeCount: number
		season: number | undefined
		topicId: string
		pageNumber: number
		episodes: PodcastEpisode[]
		totalCount: number
		isPending: boolean
		failedPageNumber: number
	}
	const [loadedEpisodePage, setLoadedEpisodePage] = useState<PodcastEpisodePageState>()
	const initialEpisodePage = {
		firstPageEpisodes,
		initialEpisodeCount,
		season,
		topicId,
		pageNumber: 1,
		episodes: firstPageEpisodes,
		totalCount: initialEpisodeCount,
		isPending: false,
		failedPageNumber: 0,
	}
	const episodePage =
		loadedEpisodePage?.firstPageEpisodes === firstPageEpisodes &&
		loadedEpisodePage.initialEpisodeCount === initialEpisodeCount &&
		loadedEpisodePage.season === season &&
		loadedEpisodePage.topicId === topicId
			? loadedEpisodePage
			: initialEpisodePage
	function resetEpisodePage(): void {
		latestRequestId.current++
		setLoadedEpisodePage(undefined)
	}
	async function openEpisodePage(pageNumber: number): Promise<void> {
		const requestId = ++latestRequestId.current
		if (pageNumber === 1 || season === undefined || initialEpisodeCount <= firstPageEpisodes.length) {
			setLoadedEpisodePage({ ...initialEpisodePage, pageNumber })
			return
		}
		// only the latest request can finish loading or report a failure
		setLoadedEpisodePage({ ...episodePage, isPending: true, failedPageNumber: 0 })
		try {
			const episodePageResult = await readPodcastEpisodePage(topicId, season, pageNumber, initialEpisodeCount)
			if (requestId === latestRequestId.current) {
				setLoadedEpisodePage({ ...initialEpisodePage, ...episodePageResult })
			}
		} catch (error) {
			if (requestId !== latestRequestId.current) {
				return
			}
			console.error("Podcast episode page read failed", error)
			setLoadedEpisodePage({ ...episodePage, isPending: false, failedPageNumber: pageNumber })
		}
	}
	return {
		...episodePage,
		openEpisodePage,
		resetEpisodePage,
		localPageNumber: episodePage.episodes === firstPageEpisodes ? episodePage.pageNumber : 1,
	}
}

// refresh the first page and its count if a deletion emptied the requested page
async function readPodcastEpisodePage(
	topicId: string,
	season: number,
	pageNumber: number,
	initialEpisodeCount: number,
) {
	const readPage = (pageIndex: number) =>
		fetchSeasonPodcastEpisodes({ topicId, season, page: pageIndex, shouldThrowOnError: true })
	const requestedEpisodePage = await readPage(pageNumber - 1)
	if (requestedEpisodePage.podcastEpisodes.length) {
		return {
			pageNumber,
			episodes: requestedEpisodePage.podcastEpisodes,
			totalCount: requestedEpisodePage.totalCount ?? initialEpisodeCount,
		}
	}
	const firstEpisodePage = await readPage(0)
	return {
		pageNumber: 1,
		episodes: firstEpisodePage.podcastEpisodes,
		totalCount: firstEpisodePage.totalCount ?? firstEpisodePage.podcastEpisodes.length,
	}
}
