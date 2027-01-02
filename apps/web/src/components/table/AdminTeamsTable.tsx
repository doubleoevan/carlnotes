import { fetchAdminTeamMembers, fetchAdminTeamTopics } from "@carlnotes/client/adminClient"
import type { AdminTeamRow, AdminTeamTopicsPage, AdminTeamTotals } from "@carlnotes/contracts/admin"
import { teamSortValues } from "@carlnotes/contracts/adminSort"
import { DEFAULT_PAGE_SIZE } from "@carlnotes/contracts/pagination"
import { toTeamPath } from "@carlnotes/contracts/seo"
import type { AdminTeamMembersPage } from "@carlnotes/contracts/teams"
import { toCountLabel } from "@carlnotes/contracts/text"
import { toServerCardPages } from "@carlnotes/core/hooks/useServerPagedCards"
import type { TablePage } from "@carlnotes/core/hooks/useTablePage"
import { toCardsPageRows } from "@carlnotes/core/lib/cardSections"
import { toCentsLabel, toDateLabel } from "@carlnotes/core/lib/labels"
import { cn } from "@carlnotes/nightshift/classNames"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { TeamAvatar } from "@/components/branding/TeamAvatar"
import { AnchorLink } from "@/components/common/AnchorLink"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { SUBTABLE_CARD_CLASS, TABLE_CLASS, TABLE_HEAD_CLASS, TABLE_SCROLL_CLASS } from "@/lib/tableClasses"
import { AdminSubtable } from "./AdminSubtable"
import { TopicsSubtableRow } from "./OwnerTopicsTable"
import { SortableHeader } from "./SortableHeader"
import { SubtableCountButton } from "./SubtableCountButton"
import { TableCard } from "./TableCard"
import { TablePagination, usePaginatedRowSort } from "./TablePagination"
import { TeamMembersTable } from "./TeamMembersTable"

/**
 * The admin console's teams table, sortable and scrollable like the users table above it.
 * A team holds no litellm key of its own, so its spend is the total of what its topics cost this month
 */
export function AdminTeamsTable({
	teams,
	server,
	totals,
}: {
	teams: AdminTeamRow[]
	server?: TablePage
	totals?: AdminTeamTotals
}) {
	// sort feeds pagination, so a sorted column reorders across every page
	const local = usePaginatedRowSort({
		rows: teams,
		valueByKey: teamSortValues,
		initialPageSize: DEFAULT_PAGE_SIZE,
	})
	const { pageRows, sort, pagination } = server ? { ...server, pageRows: teams } : local
	return (
		<TableCard>
			<div className={TABLE_SCROLL_CLASS}>
				<table className={cn(TABLE_CLASS, "min-w-3xl [&_tbody_tr:last-child>*]:border-b-0")}>
					<thead className={TABLE_HEAD_CLASS}>
						<tr>
							<SortableHeader sort={sort} sortKey="team" label="Team" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="visibility" label="Visibility" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="created" label="Created" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="members" label="Members" className="py-2 pr-4" />
							<SortableHeader sort={sort} sortKey="topics" label="Topics" className="py-2 pr-4" />
							<SortableHeader
								sort={sort}
								sortKey="scans"
								label="Scans"
								tooltip="Month-to-date scan spend across the team's topics"
								className="py-2 pr-4"
							/>
							<SortableHeader
								sort={sort}
								sortKey="chat"
								label="Chat"
								tooltip="Month-to-date chat spend across the team's topics"
								className="py-2"
							/>
						</tr>
					</thead>
					<tbody>
						{pageRows.map((team) => (
							<TeamRow key={team.teamId} team={team} />
						))}
					</tbody>
					{/* the totals span every team, not just the visible page */}
					<tfoot>
						<tr className="text-muted-foreground">
							<td className="py-2 pr-4">{`Total ${toCountLabel(totals?.teamCount ?? teams.length, "team")}`}</td>
							<td className="py-2 pr-4">{`${totals?.publicCount ?? teams.filter((team) => team.isPublic).length}/${totals?.teamCount ?? teams.length} public`}</td>
							<td className="py-2 pr-4" />
							<td className="py-2 pr-4">
								{totals?.memberCount ?? teams.reduce((memberCount, team) => memberCount + team.memberCount, 0)}
							</td>
							<td className="py-2 pr-4">
								{totals?.topicCount ?? teams.reduce((topicCount, team) => topicCount + team.topicCount, 0)}
							</td>
							<td className="py-2 pr-4">
								{toCentsLabel(
									totals?.scanSpendCents ??
										teams.reduce((scanSpendCents, team) => scanSpendCents + team.scanSpendCents, 0),
								)}
							</td>
							<td className="py-2">
								{toCentsLabel(
									totals?.chatSpendCents ??
										teams.reduce((chatSpendCents, team) => chatSpendCents + team.chatSpendCents, 0),
								)}
							</td>
						</tr>
					</tfoot>
				</table>
			</div>
			<TablePagination {...pagination} />
		</TableCard>
	)
}

// one team row: the team page link, its members and topics subtables, and what its topics cost this month
function TeamRow({ team }: { team: AdminTeamRow }) {
	// only one subtable shows at a time per row
	const [openSubtable, setOpenSubtable] = useState<"members" | "topics" | null>(null)
	const [teamTopicsPage, setTeamTopicsPage] = useState<AdminTeamTopicsPage | null>(null)
	const [teamMembers, setTeamMembers] = useState<AdminTeamMembersPage | null>(null)

	// an admin can see any team's members, private teams included
	async function handleTeamMembersClick(): Promise<void> {
		setOpenSubtable(openSubtable === "members" ? null : "members")
		if (teamMembers !== null || team.memberCount === 0) {
			return
		}
		try {
			setTeamMembers(await fetchAdminTeamMembers(team.teamId))
		} catch (error) {
			console.error("admin team members failed", error)
			toast.error("Couldn't load that team's members.")
			setOpenSubtable(null)
		}
	}

	// an admin can see every topic the team holds, whatever its visibility. the first page is loaded once and kept for
	// the session
	async function handleTeamTopicsClick(): Promise<void> {
		setOpenSubtable(openSubtable === "topics" ? null : "topics")
		if (teamTopicsPage === null && team.topicCount > 0) {
			await loadTeamTopics()
		}
	}

	// the page each topic was last read on, so an email change reloads the page that shows the topic
	const pageIndexByTopicId = useRef(new Map<string, number>())
	async function fetchTeamTopicsPage(pageIndex: number): Promise<AdminTeamTopicsPage> {
		const fetchedPage = await fetchAdminTeamTopics(team.teamId, pageIndex)
		for (const topic of fetchedPage.topics) {
			pageIndexByTopicId.current.set(topic.id, fetchedPage.page)
		}
		return fetchedPage
	}

	// read a page of the team's topics: the first one, or a changed topic's page
	async function loadTeamTopics(pageIndex = 0): Promise<void> {
		try {
			setTeamTopicsPage(await fetchTeamTopicsPage(pageIndex))
		} catch (error) {
			console.error("admin team topics failed", error)
			toast.error("Couldn't load that team's topics.")
			setOpenSubtable(null)
		}
	}

	return (
		<>
			<tr className="border-b">
				<td className="py-2 pr-4">
					{/* the team's avatar and name, linking to its team page */}
					<AnchorLink href={toTeamPath(team.teamId)} className={cn(STANDALONE_LINK_CLASS, "flex items-center gap-2")}>
						<TeamAvatar team={team} className="size-6" />
						{team.name}
					</AnchorLink>
				</td>
				<td className="py-2 pr-4">{team.isPublic ? "public" : "private"}</td>
				<td className="py-2 pr-4">{toDateLabel(team.createdAt)}</td>
				<td className="py-2 pr-4">
					{/* the member count opens this team's members under the row, closing the topics subtable for this row */}
					<SubtableCountButton
						count={team.memberCount}
						isOpen={openSubtable === "members"}
						ariaLabel={`Show ${team.name}'s members`}
						onClick={() => void handleTeamMembersClick()}
					/>
				</td>
				<td className="py-2 pr-4">
					{/* the topic count opens this team's topics under the row, closing the members subtable for this row */}
					<SubtableCountButton
						count={team.topicCount}
						isOpen={openSubtable === "topics"}
						ariaLabel={`Show ${team.name}'s topics`}
						onClick={() => void handleTeamTopicsClick()}
					/>
				</td>
				<td className="py-2 pr-4">{toCentsLabel(team.scanSpendCents)}</td>
				<td className="py-2">{toCentsLabel(team.chatSpendCents)}</td>
			</tr>
			{/* the team's members subtable. read-only mode when viewing as an admin */}
			{openSubtable === "members" && (
				<tr className="border-b">
					<td colSpan={7} className="py-2">
						{teamMembers ? (
							<TableCard className={SUBTABLE_CARD_CLASS}>
								<AdminSubtable
									queryKey={["admin-team-members", team.teamId]}
									rows={teamMembers.members}
									nextCursor={teamMembers.nextCursor}
									totalCount={teamMembers.totals.rowCount}
									initialSortKey="member"
									fetchPage={async (options) => {
										const page = await fetchAdminTeamMembers(team.teamId, options)
										return { rows: page.members, nextCursor: page.nextCursor }
									}}
									renderTable={(members) => (
										<TeamMembersTable
											teamId={team.teamId}
											members={members}
											totals={teamMembers.totals}
											hiddenMemberCount={0}
											isTeamLeader={false}
											isReadOnly
											onChanged={() => {}}
										/>
									)}
								/>
							</TableCard>
						) : (
							<CoffeeLoading className="min-h-0 justify-start py-2 text-sm" />
						)}
					</td>
				</tr>
			)}
			{/* the team's topics subtable */}
			{openSubtable === "topics" && (
				<TopicsSubtableRow
					topics={teamTopicsPage?.topics ?? null}
					tablePages={
						teamTopicsPage
							? toServerCardPages({
									queryKey: ["admin-team-topics", team.teamId],
									rows: teamTopicsPage.topics,
									position: teamTopicsPage,
									fetchPage: (pageIndex) => fetchTeamTopicsPage(pageIndex).then(toCardsPageRows("topics")),
								})
							: undefined
					}
					colSpan={7}
					onReloadPage={(topic) => void loadTeamTopics(pageIndexByTopicId.current.get(topic.id))}
				/>
			)}
		</>
	)
}
