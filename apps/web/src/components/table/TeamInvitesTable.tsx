import { sendDeleteTeamInvite } from "@carlnotes/client/teamClient"
import type { TeamsPageResponse } from "@carlnotes/contracts/teams"
import { TablePageContext } from "@carlnotes/core/hooks/useTablePage"
import { RETRY_SENT_TEAM_INVITES, SENT_TEAM_INVITES_ERROR, useSentTeamInvites } from "@carlnotes/core/hooks/useTeams"
import { TEAM_INVITES_TABLE_LABELS } from "@carlnotes/core/lib/sentInvitesTableColumns"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { Button } from "@/components/primitives/button"
import { TeamLink } from "@/components/team/TeamLink"
import { type SentInviteRow, SentInvitesTable } from "./SentInvitesTable"
import { TableCard } from "./TableCard"

export { TEAM_INVITES_TABLE_LABELS } from "@carlnotes/core/lib/sentInvitesTableColumns"

/**
 * The Teams page's team invitations table: who the member invited to their team and whether each one joined.
 * It uses the same table that the Activity page uses for topic invitations.
 */
export function SentTeamInvitesTable({
	invites: initialInvites,
	sentInviteCount,
	onReload,
}: {
	invites: TeamsPageResponse["sentInvites"]
	sentInviteCount?: number
	onReload: () => void
}) {
	const { data: invites, retry, controls } = useSentTeamInvites(initialInvites, sentInviteCount)
	const failure = retry && (
		<p role="alert">
			{SENT_TEAM_INVITES_ERROR}{" "}
			<Button variant="link" aria-label={RETRY_SENT_TEAM_INVITES} onClick={retry}>
				Try again
			</Button>
		</p>
	)
	if (!invites) {
		return (
			failure ?? (
				<TableCard>
					<CoffeeLoading className="min-h-24" />
				</TableCard>
			)
		)
	}
	// team invitations in the shape of invite table rows
	const inviteRows = invites.map((invite) => ({
		inviteId: invite.inviteId,
		target: <TeamLink team={invite} label="" />,
		targetName: invite.name,
		invitee: invite.invitee,
		inviteeEmail: invite.inviteeEmail,
		invitedAt: invite.invitedAt,
		acceptedAt: invite.joinedAt,
	}))

	// delete a team invitation. a member who already joined stays on the team
	const handleDeleteTeamInvite = async (sentInviteRow: SentInviteRow): Promise<void> => {
		const deleteInvite = invites.find((invite) => invite.inviteId === sentInviteRow.inviteId)
		if (deleteInvite) {
			await sendDeleteTeamInvite(deleteInvite.teamId, deleteInvite.inviteId)
		}
		onReload()
	}

	return (
		<TablePageContext.Provider value={controls}>
			{failure}
			<SentInvitesTable
				labels={TEAM_INVITES_TABLE_LABELS}
				inviteRows={inviteRows}
				onDeleteInvite={handleDeleteTeamInvite}
			/>
		</TablePageContext.Provider>
	)
}
