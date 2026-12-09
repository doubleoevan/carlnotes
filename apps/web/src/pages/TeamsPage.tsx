import { authClient } from "@carlnotes/client/authClient"
import { fetchTeams, sendDeleteTeam, sendRemoveTeamMember } from "@carlnotes/client/teamClient"
import { fetchAddableTopics } from "@carlnotes/client/topicClient"
import { toSessionProfileIdentity } from "@carlnotes/contracts/profiles"
import type { TeamSummary, TeamsPageResponse } from "@carlnotes/contracts/teams"
import { AvatarHeader, AvatarHeaderSkeleton } from "@carlnotes/core/components/AvatarHeader"
import { useRefreshSentTeamInvites } from "@carlnotes/core/hooks/useTeams"
import { useUserMenuUpdateBadges } from "@carlnotes/core/hooks/useUpdateCounts"
import { toLeaveTeamConfirmation } from "@carlnotes/core/lib/confirmationCopy"
import { toSectionCountLabel } from "@carlnotes/core/lib/labels"
import { Plus, Users } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { AccordionSection } from "@/components/common/AccordionSection"
import {
	WEB_AVATAR_HEADER_ELEMENTS,
	WEB_AVATAR_HEADER_SKELETON_ELEMENTS,
} from "@/components/common/avatarHeaderElements"
import { ConfirmDialog } from "@/components/common/pageDialogs"
import { UpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { PageSkeleton } from "@/components/layout/PageSkeleton"
import { Accordion } from "@/components/primitives/accordion"
import { Button } from "@/components/primitives/button"
import { EmptyListCard } from "@/components/table/TableCard"
import { SentTeamInvitesTable } from "@/components/table/TeamInvitesTable"
import { TeamsMembershipTable } from "@/components/table/TeamsMembershipTable"
import { EditTeamModal } from "@/components/team/EditTeamModal"
import { usePageTitle } from "@/hooks/usePageTitle"
import {
	HIGHLIGHTED_PAGE_BUTTON_CLASS,
	PAGE_CLASS,
	PAGE_HEADER_CLASS,
	PAGE_TITLE_CLASS,
	SECTIONS_UNDER_AVATAR_HEADER_CLASS,
} from "@/lib/styleClasses"
import { useRegisterChatContext } from "@/stores/chatPanelStore"

/**
 * The teams page: the teams the user belongs to with their role in each, the New team button, and the
 * only place to leave a team.
 */
export function TeamsPage() {
	usePageTitle("Teams")
	const { data: session } = authClient().useSession()
	const [teamsPage, setTeamsPage] = useState<TeamsPageResponse | null>(null)
	const [isLoadFailed, setIsLoadFailed] = useState(false)
	// the teams' own chat mentions and note changes, the user menu's Teams row
	const teamsUpdateBadges = useUserMenuUpdateBadges().Teams
	// the panel leads with a team's own chat room and falls back to a topic's
	useRegisterChatContext({
		topicId: null,
		teamId: null,
		name: "your teams",
		joinTeam: null,
		preferredChatRoomKind: "team",
	})
	const [isCreating, setIsCreating] = useState(false)
	const [teamToLeave, setTeamToLeave] = useState<TeamSummary | null>(null)
	const [teamToDelete, setTeamToDelete] = useState<TeamSummary | null>(null)
	// the topics the user may bring along, for the create modal's multiselect
	const [addableTopics, setAddableTopics] = useState<{ id: string; name: string }[]>([])

	// every team and invitation, reloaded after every change made from this page
	const refreshSentInvites = useRefreshSentTeamInvites()
	const reloadTeams = useCallback((): void => {
		refreshSentInvites()
		setIsLoadFailed(false)
		fetchTeams()
			.then(setTeamsPage)
			.catch(() => setIsLoadFailed(true))
	}, [refreshSentInvites])
	useEffect(() => reloadTeams(), [reloadTeams])

	// the create modal offers every topic the user may bring: theirs, every public topic, and the invite topics they can read
	const handleCreateOpen = async (): Promise<void> => {
		setAddableTopics(await fetchAddableTopics())
		setIsCreating(true)
	}

	// deleting is confirmed. a team with other members survives under a new leader, named in the toast
	const handleDeleteTeam = async (): Promise<void> => {
		if (!teamToDelete) {
			return
		}
		const deleteTeamResult = await sendDeleteTeam(teamToDelete.teamId)
		if (!deleteTeamResult) {
			toast.error("That team didn't get deleted. Try again.")
		} else if (deleteTeamResult.status === "handedOver") {
			toast(`You left ${teamToDelete.name}. @${deleteTeamResult.newLeaderUsername} leads it now.`)
		}
		setTeamToDelete(null)
		reloadTeams()
	}

	// leaving is confirmed, and the last leader is rejected with the reason
	const handleLeaveTeam = async (): Promise<void> => {
		if (!teamToLeave || !session) {
			return
		}
		await sendRemoveTeamMember(teamToLeave.teamId, session.user.id).catch((error: Error) => toast.error(error.message))
		setTeamToLeave(null)
		reloadTeams()
	}

	return (
		<main className={PAGE_CLASS}>
			{/* the page title with the same icon as its header menu item, and the New team button to the right */}
			<div className={PAGE_HEADER_CLASS}>
				<h1 className={PAGE_TITLE_CLASS}>
					<Users className="size-6" />
					Teams
					{/* the unread chat mentions across every chat room and the unread notes on the teams, in one count */}
					<UpdateCountBadge {...teamsUpdateBadges} countBadgeClassName="h-6 min-w-6 text-sm" />
				</h1>
				<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onClick={() => void handleCreateOpen()}>
					<Plus className="size-4" />
					New team
				</Button>
			</div>
			{/* whose teams these are, in their avatar header */}
			{session ? (
				<AvatarHeader
					subject={{ subjectKind: "user", user: toSessionProfileIdentity(session.user) }}
					elements={WEB_AVATAR_HEADER_ELEMENTS}
				/>
			) : (
				<AvatarHeaderSkeleton elements={WEB_AVATAR_HEADER_SKELETON_ELEMENTS} />
			)}
			<div className={SECTIONS_UNDER_AVATAR_HEADER_CLASS}>
				{teamsPage && isLoadFailed && (
					<Button variant="outline" onClick={reloadTeams}>
						Retry loading teams
					</Button>
				)}
				{/* the loading state, then the two accordion sections */}
				{teamsPage === null ? (
					isLoadFailed ? (
						<Button variant="outline" onClick={reloadTeams}>
							Retry loading teams
						</Button>
					) : (
						<PageSkeleton kind="teams" />
					)
				) : (
					<Accordion type="multiple" defaultValue={["teams", "invites"]}>
						{/* the teams the user belongs to. a user with none starts one from here */}
						<AccordionSection
							value="teams"
							title="Your teams"
							countLabel={toSectionCountLabel(teamsPage.teams.length, "team")}
						>
							{teamsPage.teams.length > 0 || teamsPage.receivedInvites.length > 0 ? (
								<TeamsMembershipTable
									teams={teamsPage.teams}
									receivedInvites={teamsPage.receivedInvites}
									onLeave={setTeamToLeave}
									onDelete={setTeamToDelete}
									onAnswered={reloadTeams}
								/>
							) : (
								<EmptyListCard>
									<button type="button" onClick={() => void handleCreateOpen()} className="sentence-link">
										Start a team.
									</button>{" "}
									Carl brews for everyone at once.
								</EmptyListCard>
							)}
						</AccordionSection>

						{/* the invitations the user sent. a received one is a row of the teams table above */}
						{(teamsPage.sentInviteCount ?? teamsPage.sentInvites.length) > 0 && (
							<AccordionSection
								value="invites"
								title="Your team invites"
								countLabel={toSectionCountLabel(teamsPage.sentInviteCount ?? teamsPage.sentInvites.length, "invite")}
							>
								<SentTeamInvitesTable
									sentInviteCount={teamsPage.sentInviteCount}
									invites={teamsPage.sentInvites}
									onReload={reloadTeams}
								/>
							</AccordionSection>
						)}
					</Accordion>
				)}
			</div>
			{/* the shared create modal with invites and the topic multiselect */}
			{isCreating && <EditTeamModal userTopics={addableTopics} onClose={() => setIsCreating(false)} />}
			{/* deleting the team hands every topic back to whoever created it */}
			{teamToDelete && (
				<ConfirmDialog
					title={`Delete ${teamToDelete.name}?`}
					confirmLabel="Delete team"
					cancelLabel="Keep it"
					onConfirm={handleDeleteTeam}
					onClose={() => setTeamToDelete(null)}
				>
					{`Its ${teamToDelete.topicCount} topic${teamToDelete.topicCount === 1 ? "" : "s"} go back to whoever created them, and the room is deleted with the team. A team with other members survives without you instead, led by a co-leader or its longest-standing member.`}
				</ConfirmDialog>
			)}
			{teamToLeave && (
				<ConfirmDialog
					{...toLeaveTeamConfirmation(teamToLeave.name)}
					onConfirm={handleLeaveTeam}
					onClose={() => setTeamToLeave(null)}
				/>
			)}
		</main>
	)
}
