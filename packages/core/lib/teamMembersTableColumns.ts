import { isLeaderRole } from "@carlnotes/contracts/enums"
import type { TeamMember, TeamMemberTotals } from "@carlnotes/contracts/teams"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ReactNode } from "react"
import type { TableColumn } from "../components/DataTable"

// the public and member views sort the same fields
export const memberSortValues = {
	member: (member: TeamMember) => member.username,
	role: (member: TeamMember) => member.role,
	visibility: (member: TeamMember) => String(member.isMemberVisible),
	active: (member: TeamMember) => String(member.isActive),
}

/**
 * Builds the shared member columns and totals without counting pending requests as members.
 */
export function toTeamMembersTableColumns({
	members,
	totals,
	hiddenMemberCount,
	hasRemovalColumns,
	renderText,
	renderMember,
	renderRole,
	renderVisibility,
	renderActive,
	renderRemove,
}: {
	members: TeamMember[]
	totals?: TeamMemberTotals
	hiddenMemberCount: number
	hasRemovalColumns: boolean
	// the cell renderers each app supplies with its own elements
	renderText: (text: string) => ReactNode
	renderMember: (member: TeamMember) => ReactNode
	renderRole: (member: TeamMember) => ReactNode
	renderVisibility: (member: TeamMember) => ReactNode
	renderActive: (member: TeamMember) => ReactNode
	renderRemove: (member: TeamMember) => ReactNode
}): TableColumn<TeamMember>[] {
	// include hidden active members in the total while preserving their privacy
	const activeMembers = members.filter((member) => member.isActive)
	const activeCount = totals?.activeCount ?? activeMembers.length
	const totalLabel = toCountLabel(activeCount + hiddenMemberCount, "member")

	// the member column's footer holds the total
	return [
		{
			key: "member",
			label: "Member",
			width: 192,
			render: renderMember,
			footer: renderText(hasRemovalColumns ? "Total" : `Total ${totalLabel}`),
		},
		// the role and visibility footers count the active members alone
		{
			key: "role",
			label: "Role",
			width: 128,
			render: renderRole,
			footer: renderText(
				toCountLabel(
					totals?.leaderCount ?? activeMembers.filter((member) => isLeaderRole(member.role)).length,
					"leader",
				),
			),
		},
		{
			key: "visibility",
			label: "Visibility",
			width: 128,
			render: renderVisibility,
			footer: renderText(
				`${totals?.shownCount ?? activeMembers.filter((member) => member.isMemberVisible).length}/${activeCount} shown`,
			),
		},
		// the active and remove columns show only to a member who can manage the team
		...(hasRemovalColumns
			? [
					{
						key: "active",
						label: "Active",
						width: 112,
						tooltip: "Active team members",
						render: renderActive,
						footer: renderText(totalLabel),
					},
					{ key: "remove", label: "", width: 56, isSortable: false, render: renderRemove },
				]
			: []),
	]
}
