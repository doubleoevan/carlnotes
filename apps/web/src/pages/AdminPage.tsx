import {
	fetchAdminConsole,
	fetchAdminSkills,
	fetchFixPromptModelRecommendations,
	retireSkillEntry,
} from "@carlnotes/client/adminClient"
import { authClient } from "@carlnotes/client/authClient"
import { fetchAdminReports } from "@carlnotes/client/reportClient"
import type { AdminConsoleResponse, AdminInspectionWeekRow, AdminSkillRow } from "@carlnotes/contracts/admin"
import { isAdminRole, isPaidPlan, plans } from "@carlnotes/contracts/enums"
import type { FixPromptModelRecommendationRow } from "@carlnotes/contracts/fixPrompts"
import { DEFAULT_PAGE_SIZE, type TableQuery } from "@carlnotes/contracts/pagination"
import { type ProfileIdentity, toSessionProfileIdentity } from "@carlnotes/contracts/profiles"
import type { AdminReportsResponse } from "@carlnotes/contracts/reports"
import { useStableCallback } from "@carlnotes/core/hooks/useStableCallback"
import { TablePageContext, useTablePage } from "@carlnotes/core/hooks/useTablePage"
import { toSectionCountLabel } from "@carlnotes/core/lib/labels"
import { visitAction } from "@carlnotes/core/lib/visitActions"
import { setOpenReportCount } from "@carlnotes/core/stores/openReportStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { Settings, ShieldUser } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { AdminTotalSummaries } from "@/components/admin/AdminTotalSummaries"
import { DailySpendCutoffsCard } from "@/components/admin/DailySpendCutoffsCard"
import { FixPromptModelRecommendationsCard } from "@/components/admin/FixPromptModelRecommendationsCard"
import { InspectionModelInventory } from "@/components/admin/InspectionModelInventory"
import { InspectionWeeksTable } from "@/components/admin/InspectionWeeksTable"
import { ManageAdminsModal } from "@/components/admin/ManageAdminsModal"
import { MobileMinimumVersionsCard } from "@/components/admin/MobileMinimumVersionsCard"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AccordionSection } from "@/components/common/AccordionSection"
import { AnchorLink } from "@/components/common/AnchorLink"
import { UpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { Accordion } from "@/components/primitives/accordion"
import { Button } from "@/components/primitives/button"
import { AdminReportsTable } from "@/components/table/AdminReportsTable"
import { AdminSubtable } from "@/components/table/AdminSubtable"
import { AdminTeamsTable } from "@/components/table/AdminTeamsTable"
import { AdminUsersTable } from "@/components/table/AdminUsersTable"
import { DataTable } from "@/components/table/DataTable"
import { usePageTitle } from "@/hooks/usePageTitle"
import { useSearchParams } from "@/hooks/useSearchParams"
import {
	HIGHLIGHTED_PAGE_BUTTON_CLASS,
	PAGE_CLASS,
	PAGE_HEADER_CLASS,
	PAGE_TITLE_CLASS,
	SKELETON_SHAPE_CLASS,
} from "@/lib/styleClasses"
import { type AdminUserChange, applyAdminUserChange } from "@/lib/userRoleChange"

/**
 * The admin-only console: a totals summary and a per-user table with inline role and budget-override edits.
 */
export function AdminPage() {
	usePageTitle("Admin")
	const { data: session } = authClient().useSession()
	const [adminConsole, setAdminConsole] = useState<AdminConsoleResponse | null>(null)
	const [isForbidden, setIsForbidden] = useState(false)
	const [isManagingAdmins, setIsManagingAdmins] = useState(false)
	// the Blocks card narrows the users table to the users under an admin block
	const [isShowingAdminBlockedUsers, setIsShowingAdminBlockedUsers] = useState(false)
	// the shown page of open reports with the query that read it, and the report that the report email linked to
	const reportTable = useTablePage(DEFAULT_PAGE_SIZE)
	const [reportsPage, setReportsPage] = useState<AdminReportsResponse & { query?: TableQuery }>({
		reports: [],
		openReportCount: 0,
	})
	const { reports, openReportCount } = reportsPage
	const focusedReportId = useSearchParams().get("report")

	// the Fix Prompt model recommendations, null until they load
	const [modelRecommendations, setModelRecommendations] = useState<FixPromptModelRecommendationRow[] | null>(null)

	// load the model recommendations, and again after each add, save, or delete of one
	const loadModelRecommendations = useCallback(() => {
		fetchFixPromptModelRecommendations()
			.then(setModelRecommendations)
			.catch(() => toast.error("Couldn't load the Fix Prompt model recommendations."))
	}, [])

	// load the console payload, and again after a deletion or resolution
	const userTable = useTablePage(DEFAULT_PAGE_SIZE)
	const teamTable = useTablePage(DEFAULT_PAGE_SIZE)
	const userQuery = userTable.query
	const teamQuery = teamTable.query
	const consoleRequest = useRef<AbortController | null>(null)
	const readTables = useCallback(() => {
		// A second edit supersedes any remaining pages from the last refresh.
		consoleRequest.current?.abort()
		const consoleAbortController = new AbortController()
		consoleRequest.current = consoleAbortController
		fetchAdminConsole(consoleAbortController.signal, userQuery, teamQuery, isShowingAdminBlockedUsers)
			.then((loadedConsole) => {
				if (!consoleAbortController.signal.aborted) {
					consoleRequest.current = null
					setIsForbidden(false)
					setAdminConsole(loadedConsole)
				}
			})
			.catch(() => {
				if (!consoleAbortController.signal.aborted) {
					setIsForbidden(true)
				}
			})
	}, [userQuery, teamQuery, isShowingAdminBlockedUsers])
	useEffect(() => {
		if (session) {
			readTables()
		}
		return () => consoleRequest.current?.abort()
	}, [readTables, session])

	// load one page of the open reports. a failed read keeps the page that is shown
	const reportQuery = reportTable.query
	const reportsRequest = useRef<AbortController | null>(null)
	const readReports = useCallback(() => {
		reportsRequest.current?.abort()
		const reportsAbortController = new AbortController()
		reportsRequest.current = reportsAbortController
		fetchAdminReports({
			table: reportQuery,
			focusedReportId: focusedReportId ?? undefined,
			signal: reportsAbortController.signal,
		})
			.then((loadedReportsPage) => {
				if (!reportsAbortController.signal.aborted) {
					setReportsPage({ ...loadedReportsPage, query: reportQuery })
					setOpenReportCount(loadedReportsPage.openReportCount)
				}
			})
			.catch(() => {
				if (!reportsAbortController.signal.aborted) {
					toast.error("Couldn't load the reports.")
				}
			})
	}, [reportQuery, focusedReportId])
	useEffect(() => {
		if (session) {
			readReports()
		}
		return () => reportsRequest.current?.abort()
	}, [readReports, session])

	useEffect(() => {
		if (session) {
			loadModelRecommendations()
		}
	}, [session, loadModelRecommendations])
	// A save can finish after the tables have moved to another page.
	const loadConsole = useStableCallback((): void => {
		readTables()
		readReports()
		loadModelRecommendations()
	})

	// refresh the whole console only when a deletion affects other rows and totals
	const handleUserChange = useStableCallback((change?: AdminUserChange): void => {
		if (!change) {
			loadConsole()
			return
		}
		// A sorted edit or an off-page promotion can change which rows belong on this page.
		const key = userQuery.sortKey
		if (
			consoleRequest.current ||
			!adminConsole?.users.some((row) => row.id === change.id) ||
			(isShowingAdminBlockedUsers && change.isAdminBlocked === false) ||
			(key === "role" && "role" in change) ||
			(key === "plan" && "plan" in change) ||
			(key === "override" && change.budgetOverrideCents !== undefined)
		) {
			readTables()
			return
		}
		setAdminConsole((current) => {
			if (!current) {
				return current
			}
			const users = applyAdminUserChange(current.users, change)
			const index = users.findIndex((row) => row.id === change.id)
			const before = current.users[index]
			const after = users[index]
			if (!before || !after) {
				return current
			}
			const totals = current.userTotals
			return {
				...current,
				users,
				blockedUserCount: current.blockedUserCount + Number(after.isAdminBlocked) - Number(before.isAdminBlocked),
				planCounts: plans.map(
					(_, i) =>
						(current.planCounts[i] ?? 0) +
						Number(plans.indexOf(after.plan) === i) -
						Number(plans.indexOf(before.plan) === i),
				),
				userTotals: {
					...totals,
					adminCount: totals.adminCount + Number(isAdminRole(after.role)) - Number(isAdminRole(before.role)),
					paidUserCount: totals.paidUserCount + Number(isPaidPlan(after.plan)) - Number(isPaidPlan(before.plan)),
					budgetCents: totals.budgetCents + after.budgetCents - before.budgetCents,
					budgetOverrideCount:
						totals.budgetOverrideCount +
						Number(after.budgetOverrideCents !== null) -
						Number(before.budgetOverrideCents !== null),
				},
			}
		})
	})

	// render nothing while the session loads
	if (!session) {
		return null
	}

	// show the no-access message after a failed load
	if (isForbidden) {
		return <main className={cn(PAGE_CLASS, "max-w-6xl")}>You do not have access to this page.</main>
	}

	// show the loaded page's own header until the console loads, with a placeholder for its button, over the animation
	if (!adminConsole) {
		return (
			<main className={ADMIN_PAGE_CLASS}>
				<AdminPageHeader user={toSessionProfileIdentity(session.user)} openReportCount={openReportCount}>
					<div aria-hidden="true" className={cn(SKELETON_SHAPE_CLASS, "h-9 w-40 rounded-md")} />
				</AdminPageHeader>
				<div className="px-safe mt-6">
					<CoffeeLoading />
				</div>
			</main>
		)
	}

	const { userTotals, teamTotals } = adminConsole
	return (
		<main className={ADMIN_PAGE_CLASS}>
			<AdminPageHeader user={toSessionProfileIdentity(session.user)} openReportCount={openReportCount}>
				<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onClick={() => setIsManagingAdmins(true)}>
					<Settings className="size-4" />
					Manage admins
				</Button>
			</AdminPageHeader>
			<div className="px-safe">
				<AdminTotalSummaries
					totals={adminConsole.totals}
					planCounts={adminConsole.planCounts}
					teamCount={teamTotals.teamCount}
					adminBlockedUserCount={adminConsole.blockedUserCount}
					isShowingAdminBlockedUsers={isShowingAdminBlockedUsers}
					onToggleAdminBlockedUsers={() => {
						userTable.controls(userTotals.userCount).pagination.setPage(0)
						setIsShowingAdminBlockedUsers((isShowing) => !isShowing)
					}}
				/>
				{/* the sections as accordions */}
				<Accordion type="multiple" defaultValue={["reports", "users", "teams"]} className="mt-4">
					{/* the open reports, resolved from here */}
					<AccordionSection value="reports" title="Reports" countLabel={toSectionCountLabel(openReportCount, "report")}>
						<TablePageContext value={reportTable.controls(openReportCount, reportsPage.query)}>
							<AdminReportsTable reports={reports} focusedReportId={focusedReportId} onResolved={loadConsole} />
						</TablePageContext>
					</AccordionSection>
					<AccordionSection value="users" title="Users" countLabel={toSectionCountLabel(userTotals.userCount, "user")}>
						<AdminUsersTable
							users={adminConsole.users}
							totals={userTotals}
							server={userTable.controls(userTotals.userCount)}
							signedInUserId={session.user.id}
							onReload={handleUserChange}
						/>
					</AccordionSection>
					<AccordionSection value="teams" title="Teams" countLabel={toSectionCountLabel(teamTotals.teamCount, "team")}>
						<AdminTeamsTable
							teams={adminConsole.teams}
							totals={teamTotals}
							server={teamTable.controls(teamTotals.teamCount)}
						/>
					</AccordionSection>
					{/* the daily spend cutoffs and the other limits */}
					<AccordionSection
						value="limits"
						title="Limits"
						countLabel={toLimitsSectionCountLabel(adminConsole.dailySpendCutoffs.cutoffs.length)}
					>
						<DailySpendCutoffsCard dailySpendCutoffs={adminConsole.dailySpendCutoffs} onSaved={loadConsole} />
					</AccordionSection>
					{/* weekly inspection totals, inspection models, and recommendations for each fix size */}
					<AccordionSection
						value="inspections"
						title="Inspections"
						countLabel={toSectionCountLabel(toInspectionCount(adminConsole.inspectionWeeks), "inspection")}
					>
						<InspectionWeeksTable inspectionWeeks={adminConsole.inspectionWeeks} />
					</AccordionSection>
					<AccordionSection value="skills" title="Skills">
						<AdminSubtable<AdminSkillRow>
							queryKey={["admin-skills", session.user.id]}
							rows={adminConsole.skillRows ?? []}
							totalCount={adminConsole.skillRowCount ?? adminConsole.skillRows?.length ?? 0}
							nextCursor={adminConsole.nextSkillCursor ?? null}
							initialSortKey="package"
							fetchPage={async (options) => {
								const page = await fetchAdminSkills(options)
								return { rows: page.skillRows, nextCursor: page.nextSkillCursor }
							}}
							renderTable={(rows) => (
								<DataTable<AdminSkillRow>
									rows={rows}
									getRowId={(row) => row.id}
									initialSort={{ key: "package", isDescending: false }}
									valueByKey={{
										package: (row) => `${row.registry}:${row.name}`,
										entry: (row) => row.api,
										status: (row) => row.reason,
									}}
									columns={[
										{ key: "package", label: "Package", width: 160, render: (row) => `${row.registry}:${row.name}` },
										{
											key: "entry",
											label: "Entry",
											width: 180,
											render: (row) =>
												row.pr ? (
													<AnchorLink href={`https://github.com/carlnotes/skills/pull/${row.pr}`}>{row.api}</AnchorLink>
												) : (
													row.api
												),
										},
										{ key: "status", label: "Reason", width: 240, render: (row) => row.reason },
										{
											key: "action",
											label: "",
											width: 100,
											render: (row) =>
												row.digest ? (
													<Button
														variant="outline"
														onClick={() => {
															if (row.digest) {
																visitAction("visit_skill_action", { action: "retire" })
																void retireSkillEntry(row.id, row.digest)
																	.then(loadConsole)
																	.catch((error) => toast.error(error.message))
															}
														}}
													>
														Retire
													</Button>
												) : null,
										},
									]}
								/>
							)}
						/>
					</AccordionSection>
					<AccordionSection value="inspectionModels" title="Inspection Models">
						<InspectionModelInventory />
					</AccordionSection>
					<AccordionSection
						value="inspectionRecommendations"
						title="Inspection Recommendations"
						countLabel={toSectionCountLabel(modelRecommendations?.length, "recommendation")}
					>
						{modelRecommendations ? (
							<FixPromptModelRecommendationsCard rows={modelRecommendations} onSaved={loadModelRecommendations} />
						) : (
							<CoffeeLoading />
						)}
					</AccordionSection>
					{/* mobile app minimum versions */}
					<AccordionSection value="mobile" title="Mobile apps">
						<MobileMinimumVersionsCard minimumVersions={adminConsole.mobileMinimumVersions} onSaved={loadConsole} />
					</AccordionSection>
				</Accordion>
			</div>
			{isManagingAdmins && (
				<ManageAdminsModal
					signedInUserId={session.user.id}
					onClose={() => setIsManagingAdmins(false)}
					onChanged={handleUserChange}
				/>
			)}
		</main>
	)
}

// the page's shell, loaded or loading. the tables stay wide, and the padding sits on each block instead of the main
const ADMIN_PAGE_CLASS = "mx-auto max-w-6xl pt-3 pb-10"

// the title and the profile link, which align under the search bar's width: the page title with the same icon as its
// header menu item, the manage admins button or its placeholder to the right, and the admin viewing the console
function AdminPageHeader({
	user,
	openReportCount,
	children,
}: {
	user: ProfileIdentity
	openReportCount: number
	children: ReactNode
}) {
	return (
		<div className="mx-auto max-w-5xl px-safe">
			<div className={PAGE_HEADER_CLASS}>
				<h1 className={PAGE_TITLE_CLASS}>
					<ShieldUser className="size-6" />
					{/* the title's top-right corner shows the open report count */}
					<span className="relative">
						Admin
						<UpdateCountBadge openReportCount={openReportCount} className="absolute -top-2 -right-3.5 z-10" />
					</span>
				</h1>
				{children}
			</div>
			{/* the admin viewing the console, with a link to their profile */}
			<UserProfileLink user={user} className="mt-2 text-sm" />
		</div>
	)
}

// summarize the cutoffs, limit, alert, and permissions in the Limits header
function toLimitsSectionCountLabel(cutoffCount: number): string {
	return [toSectionCountLabel(cutoffCount, "cutoff"), "1 limit", "1 alert", "4 permissions"].join(" · ")
}

// the Inspections started across the section's weeks
function toInspectionCount(inspectionWeeks: AdminInspectionWeekRow[]): number {
	return inspectionWeeks.reduce(
		(inspectionCount, inspectionWeek) => inspectionCount + inspectionWeek.inspectionCount,
		0,
	)
}
