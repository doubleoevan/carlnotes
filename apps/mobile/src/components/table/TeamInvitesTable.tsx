import { sendDeleteTeamInvite } from "@carlnotes/client/teamClient"
import type { TeamsPageResponse } from "@carlnotes/contracts/teams"
import { TablePageContext } from "@carlnotes/core/hooks/useTablePage"
import { RETRY_SENT_TEAM_INVITES, SENT_TEAM_INVITES_ERROR, useSentTeamInvites } from "@carlnotes/core/hooks/useTeams"
import { TEAM_INVITES_TABLE_LABELS } from "@carlnotes/core/lib/sentInvitesTableColumns"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { LoadFailedNotice } from "@/components/common/LoadFailedNotice"
import { TeamLink } from "@/components/team/TeamLink"
import { SentInvitesTable } from "./SentInvitesTable"
import { TableCard } from "./TableCard"

/**
 * Shows the team's sent invitations through the same shared invitation table.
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
		<LoadFailedNotice message={SENT_TEAM_INVITES_ERROR} retryLabel={RETRY_SENT_TEAM_INVITES} onRetry={retry} />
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
	const rows = invites.map((invite) => ({
		...invite,
		target: <TeamLink team={invite} />,
		targetName: invite.name,
		acceptedAt: invite.joinedAt,
	}))
	return (
		<TablePageContext.Provider value={controls}>
			{failure}
			<SentInvitesTable
				inviteRows={rows}
				labels={TEAM_INVITES_TABLE_LABELS}
				onDeleteInvite={async (row) => {
					const invite = invites.find((invite) => invite.inviteId === row.inviteId)
					if (invite) {
						await sendDeleteTeamInvite(invite.teamId, invite.inviteId)
					}
				}}
				onReload={onReload}
			/>
		</TablePageContext.Provider>
	)
}
