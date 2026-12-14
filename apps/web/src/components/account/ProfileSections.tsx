import { authClient } from "@carlnotes/client/authClient"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import type { TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import {
	type ProfileSectionsElements,
	ProfileSections as SharedProfileSections,
} from "@carlnotes/core/components/ProfileSections"
import {
	PROFILE_SECTION_VALUES,
	toProfileOwnTopicTablePages,
	toProfileTopicTablePages,
} from "@carlnotes/core/lib/profileSections"
import { cn } from "@carlnotes/nightshift/classNames"
import { useNavigate } from "@tanstack/react-router"
import { PAGE_SECTIONS_ELEMENTS } from "@/components/common/pageSectionsElements"
import { Accordion } from "@/components/primitives/accordion"
import { TopicUpdatesList } from "@/components/social/TopicUpdatesList"
import { OwnerTopicsTable } from "@/components/table/OwnerTopicsTable"
import { TeamsMembershipTable } from "@/components/table/TeamsMembershipTable"
import { TopicsTable } from "@/components/table/TopicsTable"
import { NewTopicEmptyCard } from "@/components/topic/NewTopicEmptyCard"
import { FLUSH_FIRST_SECTION_CLASS } from "@/lib/styleClasses"
import { useSearchBarResultKinds } from "@/stores/searchBarStore"

/**
 * The person's news, their card sections, and their topics and teams tables, each in an accordion section. The card
 * sections show the kinds the search bar's Filters menu keeps.
 */
export function ProfileSections({
	profile,
	isOwnProfile,
	onReloadProfile,
	firstNewsPage,
}: {
	profile: ProfileResponse
	// the first page of the week's news, if the server read it with the profile
	firstNewsPage?: TopicUpdatesResponse
	isOwnProfile: boolean
	onReloadProfile: () => void
}) {
	const navigate = useNavigate()
	const { data: session } = authClient().useSession()
	const searchResultKinds = useSearchBarResultKinds()
	return (
		<div className="mt-2">
			<SharedProfileSections
				profile={profile}
				isOwnProfile={isOwnProfile}
				searchResultKinds={searchResultKinds}
				topicUpdatesList={
					<TopicUpdatesList
						profileUserId={profile.userId}
						userId={session?.user.id ?? null}
						firstPage={firstNewsPage}
					/>
				}
				renderOwnerTopicsTable={(ownTopics) => (
					<OwnerTopicsTable
						topics={ownTopics}
						tablePages={toProfileOwnTopicTablePages(profile, ownTopics)}
						profileUserId={profile.userId}
						onReloadPage={onReloadProfile}
					/>
				)}
				topicsTable={
					<TopicsTable
						topics={profile.topics}
						tablePages={toProfileTopicTablePages(profile)}
						includesNonPublicTopics={profile.includesNonPublicTopics}
						isOwnerShown
					/>
				}
				teamsTable={
					<TeamsMembershipTable
						teams={profile.teams}
						receivedInvites={[]}
						isReadOnly={!isOwnProfile}
						onLeave={() => navigate({ to: "/teams" })}
						onDelete={() => navigate({ to: "/teams" })}
						onAnswered={onReloadProfile}
					/>
				}
				elements={PROFILE_SECTIONS_ELEMENTS}
			/>
		</div>
	)
}

// the shared page sections in the profile's own accordion, which sits as far under the news as the news sits under the
// avatar, and the own topics' load states
export const PROFILE_SECTIONS_ELEMENTS: ProfileSectionsElements = {
	...PAGE_SECTIONS_ELEMENTS,
	SectionsGroup: ({ children }) => (
		<Accordion
			type="multiple"
			defaultValue={[...PROFILE_SECTION_VALUES, "topics", "teams"]}
			className={cn("mt-4", FLUSH_FIRST_SECTION_CLASS)}
		>
			{children}
		</Accordion>
	),
	NewTopicEmptyCard,
}
