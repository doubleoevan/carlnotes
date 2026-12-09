import type { AdminTeamRow, AdminUserRow } from "./admin"
// the sort accessors for the users table columns
export const userSortValues = {
	user: (user: AdminUserRow) => user.username,
	email: (user: AdminUserRow) => user.email,
	role: (user: AdminUserRow) => user.role,
	plan: (user: AdminUserRow) => user.plan,
	signup: (user: AdminUserRow) => user.createdAt,
	lastLogin: (user: AdminUserRow) => user.lastLoginAt ?? "",
	topics: (user: AdminUserRow) => user.topicCount,
	teams: (user: AdminUserRow) => user.teamCount,
	storage: (user: AdminUserRow) => user.attributedBytes,
	scans: (user: AdminUserRow) => user.scanSpendCents,
	chat: (user: AdminUserRow) => user.chatSpendCents,
	inspections: (user: AdminUserRow) => user.inspectionSpendCents,
	cost: (user: AdminUserRow) => user.monthVariableCostCents,
	override: (user: AdminUserRow) => user.budgetOverrideCents,
}

// the sort accessors for the teams table columns
export const teamSortValues = {
	team: (team: AdminTeamRow) => team.name,
	visibility: (team: AdminTeamRow) => String(team.isPublic),
	created: (team: AdminTeamRow) => team.createdAt,
	members: (team: AdminTeamRow) => team.memberCount,
	topics: (team: AdminTeamRow) => team.topicCount,
	scans: (team: AdminTeamRow) => team.scanSpendCents,
	chat: (team: AdminTeamRow) => team.chatSpendCents,
}
