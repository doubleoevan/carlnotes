import { fetchProfileTopicCardsPage } from "@carlnotes/client/profileClient"
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import type { ProfileAudience } from "@carlnotes/contracts/profiles"
import { SEARCH_RESULT_KINDS, type SearchResultKind } from "@carlnotes/contracts/search"
import type { ComponentType, ReactNode } from "react"
import { useTopicCardPages } from "../hooks/useTopicCardPages"
import { toCardsPageRows, toTopicTableCount } from "../lib/cardSections"
import { toSectionCountLabel } from "../lib/labels"
import { PROFILE_SECTIONS, toProfileTopicPostCardPages } from "../lib/profileSections"
import { toShownCardSections } from "../lib/searchResultKindCards"
import type { PageSectionsElements } from "./pageSectionsElements"

export type ProfileSectionsElements = PageSectionsElements & {
	// the empty card of the person's own topics table
	NewTopicEmptyCard: ComponentType
}

/**
 * Lays out a profile's sections in order: the news, the topic, film, podcast episode, and Topic Post cards, each
 * hidden while it has none or while its kind is left out, then the topics table and the teams table.
 */
export function ProfileSections({
	profile,
	isOwnProfile,
	audience,
	searchResultKinds = SEARCH_RESULT_KINDS,
	topicUpdatesList,
	renderOwnerTopicsTable,
	topicsTable,
	teamsTable,
	elements: {
		SectionsGroup,
		PagedCardsSection,
		TopicCard,
		PodcastEpisodeCard,
		TopicPostCard,
		Section,
		EmptyCard,
		NewTopicEmptyCard,
	},
}: {
	profile: ProfileResponse
	isOwnProfile: boolean
	// the audience the page shows to, which a later page of the Topic Posts is read for
	audience?: ProfileAudience
	// the kinds of cards to show, which the web's Filters menu picks. every kind if left out
	searchResultKinds?: readonly SearchResultKind[]
	topicUpdatesList: ReactNode
	renderOwnerTopicsTable: (ownTopics: OwnerTopic[]) => ReactNode
	// the topics a visitor may read, which show while the profile has any
	topicsTable: ReactNode
	// the person's teams, which show while they are on any
	teamsTable: ReactNode
	elements: ProfileSectionsElements
}) {
	// which card sections the kept kinds show, and the topic cards of the kept kinds, which the server pages
	const { isPodcastEpisodeCardsShown, isTopicPostCardsShown } = toShownCardSections(searchResultKinds)
	const topicCards = useTopicCardPages({
		queryKey: ["profile-topic-cards", profile.userId, audience ?? null],
		rows: profile.profileTopics,
		position: profile.profileTopicsPage,
		searchResultKinds,
		fetchPage: (page, topicFeedKindsQuery) =>
			fetchProfileTopicCardsPage(profile.userId, page, { audience, topicFeedKindsQuery }).then(
				toCardsPageRows("profileTopics"),
			),
	})

	// the person's own topics with their owner columns, or the topics anyone else reads
	const ownTopics = isOwnProfile ? (profile.ownTopics ?? null) : null
	const toTopicsSectionContent = (): ReactNode => {
		if (ownTopics) {
			return ownTopics.length > 0 ? renderOwnerTopicsTable(ownTopics) : <NewTopicEmptyCard />
		}
		return profile.topics.length > 0 ? topicsTable : <EmptyCard text="No public topics." />
	}
	return (
		<>
			{/* the person's news, which they read whole and anyone else reads as its public rows */}
			{topicUpdatesList}
			<SectionsGroup>
				{/* the films come right before the podcast episodes, and the Topic Posts section lists every published
				    one */}
				<PagedCardsSection
					section={PROFILE_SECTIONS.profileTopics}
					rows={topicCards.rows}
					serverPages={topicCards.serverPages}
					renderCard={(topic) => <TopicCard topic={topic} />}
				/>
				<PagedCardsSection
					isHidden={!isPodcastEpisodeCardsShown}
					section={PROFILE_SECTIONS.profileTopicPodcastEpisodeVideos}
					rows={profile.profileTopicPodcastEpisodeVideos}
					renderCard={(podcastEpisodeCard) => (
						<PodcastEpisodeCard podcastEpisodeCard={podcastEpisodeCard} videoSurface="profile-videos" />
					)}
				/>
				<PagedCardsSection
					isHidden={!isPodcastEpisodeCardsShown}
					section={PROFILE_SECTIONS.profilePodcastEpisodes}
					rows={profile.profilePodcastEpisodes}
					renderCard={(podcastEpisodeCard) => <PodcastEpisodeCard podcastEpisodeCard={podcastEpisodeCard} />}
				/>
				<PagedCardsSection
					isHidden={!isTopicPostCardsShown}
					section={PROFILE_SECTIONS.profileTopicPosts}
					rows={profile.profileTopicPosts}
					serverPages={toProfileTopicPostCardPages(profile, audience)}
					renderCard={(topicPost) => <TopicPostCard topicPost={topicPost} />}
				/>

				{/* the two tables, each under its title with its count at the far right, as the card sections are */}
				<Section
					value="topics"
					title="All Topics"
					countLabel={toSectionCountLabel(toTopicTableCount(profile), "topic")}
				>
					{toTopicsSectionContent()}
				</Section>
				<Section
					value="teams"
					title="All Teams"
					countLabel={toSectionCountLabel(profile.teamCount ?? profile.teams.length, "team")}
				>
					{profile.teams.length > 0 ? (
						teamsTable
					) : (
						<EmptyCard text={isOwnProfile ? "You are on no teams yet." : "No public teams."} />
					)}
				</Section>
			</SectionsGroup>
		</>
	)
}
