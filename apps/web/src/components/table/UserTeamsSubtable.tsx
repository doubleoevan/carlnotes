import { fetchAdminUserTeams } from "@carlnotes/client/adminClient"
import { toTeamPath } from "@carlnotes/contracts/seo"
import type { TeamSummariesPage } from "@carlnotes/contracts/teams"
import { toCentsLabel } from "@carlnotes/core/lib/labels"
import { cn } from "@carlnotes/nightshift/classNames"
import { useEffect, useState } from "react"
import { TeamAvatar } from "@/components/branding/TeamAvatar"
import { AnchorLink } from "@/components/common/AnchorLink"
import { useIsVisible } from "@/hooks/useIsVisible"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { SUBTABLE_CARD_CLASS, TABLE_CLASS, TABLE_HEAD_CLASS, TABLE_SCROLL_CLASS } from "@/lib/tableClasses"
import { TableCard } from "./TableCard"
import { TablePageFailedNotice } from "./TablePageFailedNotice"

// the teams one user belongs to, read-only under their row: the team link, their role, and the team's numbers
export function UserTeamsSubtable({
	page: { teams, nextCursor },
	userId,
	setPage,
}: {
	page: TeamSummariesPage
	userId: string
	setPage: (page: TeamSummariesPage) => void
}) {
	return (
		<TableCard className={SUBTABLE_CARD_CLASS}>
			<div className={TABLE_SCROLL_CLASS}>
				<table className={TABLE_CLASS}>
					<thead className={TABLE_HEAD_CLASS}>
						<tr>
							<th className="py-2 pr-4 font-normal">Team</th>
							<th className="py-2 pr-4 font-normal">Role</th>
							<th className="py-2 pr-4 font-normal">Visibility</th>
							<th className="py-2 pr-4 font-normal">Members</th>
							<th className="py-2 pr-4 font-normal">Topics</th>
							<th className="py-2 pr-4 font-normal">Scans</th>
							<th className="py-2 font-normal">Chat</th>
						</tr>
					</thead>
					<tbody>
						{teams.map((team) => (
							<tr key={team.teamId} className="border-b last:border-b-0">
								<td className="py-2 pr-4">
									<AnchorLink
										href={toTeamPath(team.teamId)}
										className={cn(STANDALONE_LINK_CLASS, "flex items-center gap-2")}
									>
										<TeamAvatar team={team} className="size-6" />
										{team.name}
									</AnchorLink>
								</td>
								<td className="py-2 pr-4">{team.role}</td>
								<td className="py-2 pr-4">{team.isPublic ? "public" : "private"}</td>
								<td className="py-2 pr-4">{team.memberCount}</td>
								<td className="py-2 pr-4">{team.topicCount}</td>
								<td className="py-2 pr-4">{toCentsLabel(team.scanSpendCents)}</td>
								<td className="py-2">{toCentsLabel(team.chatSpendCents)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{nextCursor && (
				<NextUserTeams key={nextCursor} userId={userId} cursor={nextCursor} pageTeams={teams} setPage={setPage} />
			)}
		</TableCard>
	)
}

// Load the next rows only when the bottom of this user's table comes into view.
function NextUserTeams({
	userId,
	cursor,
	pageTeams,
	setPage,
}: {
	userId: string
	cursor: string
	pageTeams: TeamSummariesPage["teams"]
	setPage: (page: TeamSummariesPage) => void
}) {
	const { ref, isVisible } = useIsVisible<HTMLDivElement>("0px")
	const [failed, setFailed] = useState(false)
	useEffect(() => {
		if (!isVisible || failed) {
			return
		}
		const controller = new AbortController()
		void fetchAdminUserTeams(userId, cursor, controller.signal)
			.then((page) => {
				if (!controller.signal.aborted) {
					setPage({ ...page, teams: [...pageTeams, ...page.teams] })
				}
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setFailed(true)
				}
			})
		return () => controller.abort()
	}, [userId, cursor, pageTeams, setPage, failed, isVisible])
	return (
		<div ref={ref}>
			{failed && (
				<TablePageFailedNotice
					message="Couldn't load more teams."
					retryLabel="Retry loading teams"
					onRetry={() => setFailed(false)}
				/>
			)}
		</div>
	)
}
