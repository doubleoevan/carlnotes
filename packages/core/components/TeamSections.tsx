import { fetchTeamTopicCardsPage } from "@carlnotes/client/teamClient"
import { SEARCH_RESULT_KINDS, type SearchResultKind } from "@carlnotes/contracts/search"
import type { TeamPageResponse } from "@carlnotes/contracts/teams"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ComponentType, ReactNode } from "react"
import { useTopicCardPages } from "../hooks/useTopicCardPages"
import { TEAM_SECTIONS, toCardsPageRows, toTeamTopicPostCardPages, toTopicTableCount } from "../lib/cardSections"
import { toSectionCountLabel } from "../lib/labels"
import { toShownCardSections } from "../lib/searchResultKindCards"
import type { PageSectionsElements } from "./pageSectionsElements"

export type TeamSectionsElements = PageSectionsElements & {
	// the line under the members table that counts the members it does not list
	MoreMembersLine: ComponentType<{ children: string }>
}

/**
 * Lays out a team page's sections in order: the topic, film, podcast episode, and Topic Post cards, each hidden while
 * it has none or while its kind is left out, then the members, the topics, and the notes.
 */
export function TeamSections({
	teamPage,
	searchResultKinds = SEARCH_RESULT_KINDS,
	topicUpdatesList,
	membersTable,
	topicsTable,
	notesSection,
	elements: {
		SectionsGroup,
		PagedCardsSection,
		TopicCard,
		PodcastEpisodeCard,
		TopicPostCard,
		Section,
		EmptyCard,
		MoreMembersLine,
	},
}: {
	teamPage: TeamPageResponse
	// the kinds of cards to show, which the web's Filters menu picks. every kind if left out
	searchResultKinds?: readonly SearchResultKind[]
	topicUpdatesList?: ReactNode
	membersTable: ReactNode
	// the team's topics table, which shows while the team has any
	topicsTable: ReactNode
	notesSection: ReactNode
	elements: TeamSectionsElements
}) {
	// the active members, shown or not, as the header counts them
	const { hiddenMemberCount } = teamPage
	const memberCount = teamPage.members.filter((member) => member.isActive).length + hiddenMemberCount
	// which card sections the kept kinds show, and the topic cards of the kept kinds, which the server pages
	const { isPodcastEpisodeCardsShown, isTopicPostCardsShown } = toShownCardSections(searchResultKinds)
	const topicCards = useTopicCardPages({
		queryKey: ["team-topic-cards", teamPage.teamId],
		rows: teamPage.topicCards,
		position: teamPage.topicCardsPage,
		searchResultKinds,
		fetchPage: (page, topicFeedKindsQuery) =>
			fetchTeamTopicCardsPage(teamPage.teamId, page, topicFeedKindsQuery).then(toCardsPageRows("topicCards")),
	})
	return (
		<>
			{topicUpdatesList}
			<SectionsGroup>
				{/* the films sit right before the podcast episodes */}
				<PagedCardsSection
					section={TEAM_SECTIONS.topicCards}
					rows={topicCards.rows}
					serverPages={topicCards.serverPages}
					renderCard={(topic) => <TopicCard topic={topic} />}
				/>
				<PagedCardsSection
					isHidden={!isPodcastEpisodeCardsShown}
					section={TEAM_SECTIONS.topicPodcastEpisodeVideoCards}
					rows={teamPage.topicPodcastEpisodeVideoCards ?? []}
					renderCard={(podcastEpisodeCard) => (
						<PodcastEpisodeCard podcastEpisodeCard={podcastEpisodeCard} videoSurface="team-videos" />
					)}
				/>
				<PagedCardsSection
					isHidden={!isPodcastEpisodeCardsShown}
					section={TEAM_SECTIONS.podcastEpisodeCards}
					rows={teamPage.podcastEpisodeCards}
					renderCard={(podcastEpisodeCard) => <PodcastEpisodeCard podcastEpisodeCard={podcastEpisodeCard} />}
				/>
				<PagedCardsSection
					isHidden={!isTopicPostCardsShown}
					section={TEAM_SECTIONS.topicPostCards}
					rows={teamPage.topicPostCards}
					serverPages={toTeamTopicPostCardPages(teamPage)}
					renderCard={(topicPost) => <TopicPostCard topicPost={topicPost} />}
				/>

				{/* the members, with the count of those the table does not list */}
				<Section value="members" title="Team members" countLabel={toSectionCountLabel(memberCount, "member")}>
					{membersTable}
					{hiddenMemberCount > 0 && (
						<MoreMembersLine>{`and ${toCountLabel(hiddenMemberCount, "more member")}`}</MoreMembersLine>
					)}
				</Section>

				{/* the team's topics */}
				<Section
					value="topics"
					title="All Topics"
					countLabel={toSectionCountLabel(toTopicTableCount(teamPage), "topic")}
				>
					{teamPage.topics.length === 0 ? <EmptyCard text="No topics on this team yet." /> : topicsTable}
				</Section>
			</SectionsGroup>

			{/* the team's notes last */}
			{notesSection}
		</>
	)
}
