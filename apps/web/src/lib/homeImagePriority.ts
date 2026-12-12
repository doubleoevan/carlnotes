// which home cards share the browser's initial image priority: the first three of the first open section that shows a
// card
import type { HomeResponse } from "@carlnotes/contracts/home"
import type { SearchResultKind } from "@carlnotes/contracts/search"
import { HOME_SECTIONS } from "@carlnotes/core/lib/homeFaces"
import { toShownCardSections, toShownTopicCards } from "@carlnotes/core/lib/searchResultKindCards"

/**
 * Returns the first open home section, in the page's order, that shows a card for the kinds the Filters menu keeps.
 */
export function firstShownCardSection({
	home,
	openSections,
	isSignedIn,
	searchResultKinds,
}: {
	// the home payload, the open sections' values, whether a user is signed in, and the kinds the Filters menu keeps
	home: HomeResponse | undefined | null
	openSections: string[]
	isSignedIn: boolean
	searchResultKinds: readonly SearchResultKind[]
}): string | undefined {
	if (!home) {
		return undefined
	}

	// how many cards each section shows for the kinds the Filters menu keeps
	const { isTopicCardsShown, isPodcastEpisodeCardsShown, isTopicPostCardsShown } =
		toShownCardSections(searchResultKinds)
	const toShownCount = (isShown: boolean, rows: unknown[] | null | undefined): number =>
		isShown ? (rows?.length ?? 0) : 0
	const shownCardCounts: Record<keyof typeof HOME_SECTIONS, number> = {
		homeTopics: toShownTopicCards(home.homeTopics, searchResultKinds).length,
		homeTopicPodcastEpisodeVideos: toShownCount(isPodcastEpisodeCardsShown, home.homeTopicPodcastEpisodeVideos),
		newestTopicPodcastEpisodeVideos: toShownCount(isPodcastEpisodeCardsShown, home.newestTopicPodcastEpisodeVideos),
		homePodcastEpisodes: toShownCount(isPodcastEpisodeCardsShown, home.homePodcastEpisodes),
		newestPodcastEpisodes: toShownCount(isPodcastEpisodeCardsShown, home.newestPodcastEpisodes),
		homeTopicPosts: toShownCount(isTopicPostCardsShown, home.homeTopicPosts),
		newestTopicPosts: toShownCount(isTopicPostCardsShown, home.newestTopicPosts),
		yourTopics: toShownCount(isSignedIn && isTopicCardsShown, home.yourTopics?.topics),
	}

	// the first open section in the page's order that shows any card
	for (const key of Object.keys(HOME_SECTIONS) as (keyof typeof HOME_SECTIONS)[]) {
		if (shownCardCounts[key] > 0 && openSections.includes(HOME_SECTIONS[key].value)) {
			return HOME_SECTIONS[key].value
		}
	}
	return undefined
}

/**
 * Returns whether a card is one of the first three of the section that takes the initial image priority.
 */
export function isLeadingCard(firstSection: string | undefined, section: string, index: number | null): boolean {
	return firstSection === section && index !== null && index < 3
}
