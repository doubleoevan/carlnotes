import { authClient } from "@carlnotes/client/authClient"
import { sendRemoveTopicFromTeam } from "@carlnotes/client/teamClient"
import { isLeaderRole } from "@carlnotes/contracts/enums"
import type { TeamPageResponse } from "@carlnotes/contracts/teams"
import { TeamSections as SharedTeamSections, type TeamSectionsElements } from "@carlnotes/core/components/TeamSections"
import { TEAM_TOPICS_TOOLTIP, toTeamTopicTablePages } from "@carlnotes/core/lib/cardSections"
import type { ReactNode } from "react"
import { PAGE_SECTIONS_ELEMENTS } from "@/components/common/pageSectionsElements"
import { TopicUpdatesList } from "@/components/social/TopicUpdatesList"
import { TableCard } from "@/components/table/TableCard"
import { TeamMembersTable } from "@/components/table/TeamMembersTable"
import { TopicsTable } from "@/components/table/TopicsTable"
import { useSearchBarResultKinds } from "@/stores/searchBarStore"

/**
 * A team page's sections inside the page's accordion: the card sections, the members, the topics with a leader's
 * remove, and the notes section the page passes. The card sections show the kinds the search bar's Filters menu
 * keeps.
 */
export function TeamSections({
	teamPage,
	notesSection,
	onChanged,
}: {
	teamPage: TeamPageResponse
	notesSection: ReactNode
	onChanged: () => void
}) {
	const { data: session } = authClient().useSession()
	const isTeamLeader = isLeaderRole(teamPage.role)
	const searchResultKinds = useSearchBarResultKinds()
	return (
		<SharedTeamSections
			teamPage={teamPage}
			searchResultKinds={searchResultKinds}
			topicUpdatesList={
				(teamPage.isPublic || teamPage.role) && (
					<TopicUpdatesList
						key={teamPage.teamId}
						profileUserId={null}
						teamId={teamPage.teamId}
						userId={session?.user.id ?? null}
						firstPage={teamPage.teamTopicUpdates ?? undefined}
					/>
				)
			}
			membersTable={
				<TableCard className="mb-2">
					<TeamMembersTable
						memberPage={teamPage}
						teamId={teamPage.teamId}
						members={teamPage.members}
						hiddenMemberCount={teamPage.hiddenMemberCount}
						isTeamLeader={isTeamLeader}
						onChanged={onChanged}
					/>
				</TableCard>
			}
			topicsTable={
				<TopicsTable
					topics={teamPage.topics}
					tablePages={toTeamTopicTablePages(teamPage)}
					includesNonPublicTopics={Boolean(teamPage.role)}
					topicTooltip={TEAM_TOPICS_TOOLTIP}
					onRemoveTopic={
						isTeamLeader
							? (topic) => void sendRemoveTopicFromTeam(teamPage.teamId, topic.id).then(onChanged)
							: undefined
					}
				/>
			}
			notesSection={notesSection}
			elements={TEAM_SECTIONS_ELEMENTS}
		/>
	)
}

// the shared page sections inside the page's accordion, with the line that counts the members the table leaves out
export const TEAM_SECTIONS_ELEMENTS: TeamSectionsElements = {
	...PAGE_SECTIONS_ELEMENTS,
	MoreMembersLine: ({ children }) => <p className="text-muted-foreground pb-2 pl-4 text-xs">{children}</p>,
}
