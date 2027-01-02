import { authClient } from "@carlnotes/client/authClient"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import type { TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import {
	type ProfileSectionsElements,
	ProfileSections as SharedProfileSections,
} from "@carlnotes/core/components/ProfileSections"
import { useProfileTeams } from "@carlnotes/core/hooks/useProfileTeams"
import { toProfileOwnTopicTablePages, toProfileTopicTablePages } from "@carlnotes/core/lib/profileSections"
import { PAGE_SECTIONS_ELEMENTS } from "@/components/common/pageSectionsElements"
import { TopicUpdatesList } from "@/components/social/TopicUpdatesList"
import { OwnerTopicsTable } from "@/components/table/OwnerTopicsTable"
import { TeamsMembershipTable } from "@/components/table/TeamsMembershipTable"
import { TopicsTable } from "@/components/table/TopicsTable"
import { NewTopicEmptyCard } from "@/components/topic/NewTopicEmptyCard"

/** Show the profile tables and cards with the reader’s current access. */
export function ProfileSections({
	profile,
	firstNewsPage,
	isOwnProfile,
	onReload,
}: {
	profile: ProfileResponse
	// the first page of the week's news, read with the profile in its page read
	firstNewsPage?: TopicUpdatesResponse
	isOwnProfile: boolean
	onReload: () => void
}) {
	const { data: session } = authClient().useSession()
	const teams = useProfileTeams(profile)
	return (
		<SharedProfileSections
			profile={profile}
			isOwnProfile={isOwnProfile}
			topicUpdatesList={
				<TopicUpdatesList profileUserId={profile.userId} userId={session?.user.id ?? null} firstPage={firstNewsPage} />
			}
			renderOwnerTopicsTable={(loadedOwnTopics) => (
				<OwnerTopicsTable
					topics={loadedOwnTopics}
					tablePages={toProfileOwnTopicTablePages(profile, loadedOwnTopics)}
					profileUserId={profile.userId}
					onReloadPage={onReload}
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
			teamsTable={<TeamsMembershipTable teams={teams} isReadOnly={!isOwnProfile} onChanged={onReload} />}
			elements={PROFILE_SECTIONS_ELEMENTS}
		/>
	)
}

// the shared page sections, and the empty card of the person's own topics
const PROFILE_SECTIONS_ELEMENTS: ProfileSectionsElements = {
	...PAGE_SECTIONS_ELEMENTS,
	NewTopicEmptyCard,
}
