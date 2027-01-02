// the helpers for the topic page's reads: the gate, the scan history, and the owner, team, and invite fields

import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import { isDailyFrequency } from "@carlnotes/contracts/enums"
import type { Invite } from "@carlnotes/contracts/invites"
import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicAccessResponse, TopicGateResponse, TopicResponse, TopicScan } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { toDiscoverableRepositoryFilter } from "@carlnotes/db/contentFilters"
import { dailyTopicIdsWithinLimit } from "@carlnotes/db/dailyTopicLimits"
import { isMonthlyBudgetCutoffPassed } from "@carlnotes/db/monthlyBudgetCutoffs"
import { dailyScanLimit } from "@carlnotes/db/quotas"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toInspectionRepositoryGrantFilter } from "@carlnotes/db/topicViewAccess"
import { and, count, eq, inArray, not, or, sql } from "drizzle-orm"
import { isAllowed, isMonthlySpendExhausted } from "../authorization"
import { withAvatarVersion } from "../avatars"
import { loadPendingTopicInvites } from "../invite/invites"
import { loadHomeTopics } from "./homeOrder"
import { scansRemaining } from "./quotas"

/**
 * Loads the gate response of an invite topic, or null for a public, private, or missing topic.
 */
export function loadTopicGateResponse(topicId: string): Promise<TopicGateResponse | null>
export function loadTopicGateResponse(topicId: string, userId: string | null): Promise<TopicAccessResponse | null>
export async function loadTopicGateResponse(
	topicId: string,
	userId?: string | null,
): Promise<TopicAccessResponse | null> {
	if (userId) {
		// Read only the Topic name and the details needed for recovery.
		const [closedRepository] = await db
			.select({
				topicName: topics.name,
				repositoryVisibility: inspectionRepositories.repositoryVisibility,
				accessChange: inspectionRepositories.accessChange,
				pauseReason: inspectionRepositories.pauseReason,
			})
			.from(topics)
			.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topics.id))
			.where(
				and(
					eq(topics.id, topicId),
					eq(topics.ownerId, userId),
					eq(inspectionRepositories.ownerId, userId),
					not(toInspectionRepositoryGrantFilter()),
				),
			)
		if (closedRepository) {
			// Use the confirmed reason when GitHub supplied one.
			const { accessChange, repositoryVisibility, pauseReason } = closedRepository
			const recoveryReason =
				accessChange === "private" || accessChange === "deleted"
					? accessChange
					: repositoryVisibility === "public"
						? "unavailable"
						: "lost"
			// Allow Check again only for a previously public repository.
			return {
				error: "forbidden",
				gatedVisibility: "inspection",
				topicName: closedRepository.topicName,
				inspectionRecovery: {
					reason: recoveryReason,
					canCheck: repositoryVisibility === "public" && pauseReason === "unavailable",
				},
			}
		}
	}

	// The invitation gate includes the title, which may identify a private repository.
	const [topic] = await db
		.select({ visibility: topics.visibility, name: topics.name })
		.from(topics)
		.where(and(eq(topics.id, topicId), toDiscoverableRepositoryFilter()))
	return topic ? toTopicGateResponse(topic) : null
}

/**
 * Returns the gate response of an invite topic, naming the topic, or null for a public or private topic.
 */
export function toTopicGateResponse(
	topic: Pick<typeof topics.$inferSelect, "visibility" | "name">,
): TopicGateResponse | null {
	// a public topic has no gate, and a private topic does not exist for someone who may not see it
	return topic.visibility === "invite" ? { error: "forbidden", gatedVisibility: "invite", topicName: topic.name } : null
}

/**
 * Returns the latest succeeded topic scan with its duration, and the recap of the newest succeeded topic scan that
 * wrote one, which the scan read reads. A scan that reviewed nothing writes no recap, and never blanks the recap of the
 * scan before it.
 */
export function toLastTopicScanFields(
	scanHistory: TopicScan[],
	lastScanSummary: string | null,
): { lastSucceededTopicScan: TopicScan | null; scanSummary: string | null; lastScanDurationMs: number | null } {
	// without a succeeded topic scan, there is nothing to read
	const lastSucceededTopicScan = toLastSucceededTopicScan(scanHistory)
	if (!lastSucceededTopicScan) {
		return { lastSucceededTopicScan: null, scanSummary: null, lastScanDurationMs: null }
	}
	return {
		lastSucceededTopicScan,
		scanSummary: lastScanSummary || null,
		lastScanDurationMs: toScanDurationMs(lastSucceededTopicScan),
	}
}

/**
 * Returns how long a scan took in milliseconds, or null for no scan or one still running.
 */
export function toScanDurationMs(
	scan: { startedAt: Date | string; finishedAt: Date | string | null } | null | undefined,
): number | null {
	return scan?.finishedAt ? new Date(scan.finishedAt).getTime() - new Date(scan.startedAt).getTime() : null
}

// the raw scan columns that the topic response reads
type TopicScanRow = {
	id: string
	status: TopicScan["status"]
	startedAt: Date
	finishedAt: Date | null
	stoppedAt: Date | null
	// the counts, the cost, and the error
	foundCount: number
	keptCount: number
	filteredCount: number
	cost: string
	error: string | null
}

// the scan rows in the topic response's shape, stopped scans left out and the cost shown only with spend access
export function toScanHistory(scanRows: TopicScanRow[], canSeeSpend: boolean): TopicScan[] {
	return scanRows.filter((scan) => scan.stoppedAt === null).map((scan) => toTopicScan(scan, canSeeSpend))
}

/**
 * Returns one scan row in the topic response's shape, with the cost shown only with spend access.
 */
export function toTopicScan(scan: TopicScanRow, canSeeSpend: boolean): TopicScan {
	return {
		id: scan.id,
		status: scan.status,
		// the Scan's times as iso strings
		startedAt: scan.startedAt.toISOString(),
		finishedAt: scan.finishedAt?.toISOString() ?? null,
		stoppedAt: scan.stoppedAt?.toISOString() ?? null,
		// the counts, and the cost in dollars where spend is visible
		foundCount: scan.foundCount,
		keptCount: scan.keptCount,
		filteredCount: scan.filteredCount,
		costDollars: canSeeSpend ? Number(scan.cost) : null,
		error: scan.error,
		podcastEpisode: null,
	}
}

// the owner fields that the topic page reads
export async function toInviteAndScanFields(
	userId: string | null,
	topic: typeof topics.$inferSelect,
	isTopicOwner: boolean,
	areInvitesDeferred = false,
): Promise<{
	inviteRows: Invite[]
	inviteCursor?: string
	manualScansRemaining: number | null
	manualScanLimit: number | null
	isManualScanPaused: boolean
	isSpendExhausted: boolean
}> {
	// the invite list is the owner's alone, and it loads beside the scan fields
	const [pendingTopicInvitesPage, scanFields] = await Promise.all([
		isTopicOwner && !areInvitesDeferred ? loadPendingTopicInvites(topic.id) : null,
		toScanFields(userId, topic),
	])
	return {
		inviteRows: pendingTopicInvitesPage?.invites ?? [],
		inviteCursor: pendingTopicInvitesPage?.nextCursor,
		...scanFields,
	}
}

// the manual scan quota and the spend checks, which belong to whoever may scan
async function toScanFields(
	userId: string | null,
	topic: typeof topics.$inferSelect,
): Promise<{
	manualScansRemaining: number | null
	manualScanLimit: number | null
	isManualScanPaused: boolean
	isSpendExhausted: boolean
}> {
	// a visitor has no quota and no spend
	if (!userId) {
		return { manualScansRemaining: null, manualScanLimit: null, isManualScanPaused: false, isSpendExhausted: false }
	}

	// only someone who may scan needs their limit, and their spend checked against the manual scans cutoff and the
	// whole budget
	const canScan = await isAllowed(userId, "scan:request", topic)
	const [manualScansRemaining, manualScanLimit, isManualScanPaused, isSpendExhausted] = await Promise.all([
		scansRemaining(userId, canScan),
		canScan ? dailyScanLimit(userId) : null,
		canScan ? isMonthlyBudgetCutoffPassed(userId, "manualScans") : false,
		canScan ? isMonthlySpendExhausted(userId) : false,
	])
	return { manualScansRemaining, manualScanLimit, isManualScanPaused, isSpendExhausted }
}

/**
 * Loads the topic owner's public identity, or null if the owner's row is gone.
 */
export async function loadTopicOwner(ownerId: string): Promise<ProfileIdentity | null> {
	const [ownerRow] = await db
		.select({
			userId: users.id,
			username: users.username,
			avatarSource: users.avatarSource,
			avatarKey: users.avatarKey,
		})
		.from(users)
		.where(eq(users.id, ownerId))
	return ownerRow ? withAvatarVersion(ownerRow) : null
}

// the team fields for the team page includes the owning team, the user's membership and rooms, how many teams
export async function toTeamFields(
	topicId: string,
	teamId: string | null,
	userId: string | null,
): Promise<
	Pick<TopicResponse, "team" | "isTeamMember" | "roomTeams" | "teamCount" | "hasRequestedToJoin"> & {
		teamLink: TopicResponse["teamLink"]
	}
> {
	// the owning team's own row, the source of both the badge fields and the byline, and the teams that have this
	// topic: the owning team in the topic's own column, and one shared row for each
	const [[teamRow], [sharedTeams]] = await Promise.all([
		teamId
			? db
					.select({ name: teams.name, isPublic: teams.isPublic, avatarKey: teams.avatarKey })
					.from(teams)
					.where(eq(teams.id, teamId))
			: [],
		db.select({ sharedTeamCount: count() }).from(teamTopics).where(eq(teamTopics.topicId, topicId)),
	])
	const team = teamId && teamRow ? { teamId, name: teamRow.name, isPublic: teamRow.isPublic } : null
	const teamCount = (sharedTeams?.sharedTeamCount ?? 0) + (teamId ? 1 : 0)

	// the byline's link to the owning team, which only a credited team gets
	const isPublicTeam = teamRow?.isPublic === true
	const toTeamLink = (isCredited: boolean): TopicResponse["teamLink"] =>
		isCredited && teamId && teamRow
			? { teamId, name: teamRow.name, avatarVersion: toAvatarKeyVersion(teamRow.avatarKey) }
			: null

	// the user's status for this team
	if (!userId) {
		return {
			team,
			isTeamMember: false,
			teamLink: toTeamLink(isPublicTeam),
			roomTeams: [],
			teamCount,
			hasRequestedToJoin: false,
		}
	}

	// a membership on any of the shared teams counts as membership
	const isTeamMember = [
		inArray(
			teamMembers.teamId,
			db.select({ teamId: teamTopics.teamId }).from(teamTopics).where(eq(teamTopics.topicId, topicId)),
		),
	]
	if (teamId) {
		isTeamMember.push(eq(teamMembers.teamId, teamId))
	}

	// this user's membership rows across teams, in name order. an "asked to join" team is a request waiting on a leader
	const topicTeamMemberRows = await db
		.select({ teamId: teams.id, name: teams.name, isActive: teamMembers.isActive })
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(and(eq(teamMembers.userId, userId), or(...isTeamMember)))
		.orderBy(sql`lower(${teams.name})`)

	// an active team member row allows access to that team's chat room
	const chatRoomTeamRows = topicTeamMemberRows
		.filter((teamMemberRow) => teamMemberRow.isActive)
		.map((teamMemberRow) => ({ teamId: teamMemberRow.teamId, name: teamMemberRow.name }))
	const hasRequestedToJoin = topicTeamMemberRows.some((memberRow) => !memberRow.isActive && memberRow.teamId === teamId)

	// the owning team's own membership is what credits a private team's link
	const isOwningMember = teamId !== null && chatRoomTeamRows.some((roomTeamRow) => roomTeamRow.teamId === teamId)
	return {
		team,
		isTeamMember: chatRoomTeamRows.length > 0,
		teamLink: toTeamLink(isPublicTeam || isOwningMember),
		roomTeams: chatRoomTeamRows,
		teamCount,
		hasRequestedToJoin,
	}
}

/**
 * The most recent succeeded scan in a newest-first history. A later failed scan does not replace the last successful result.
 */
export function toLastSucceededTopicScan(scanHistory: TopicScan[]): TopicScan | undefined {
	return scanHistory.find((topicScan) => topicScan.status === "succeeded")
}

/**
 * Whether the owner holds more daily topics than their plan allows, leaving this topic's frequency skipped and unscanned.
 */
export async function toDailyFrequencyPaused(
	topic: Pick<typeof topics.$inferSelect, "id" | "ownerId" | "frequency" | "topicKind">,
	isTopicOwner: boolean,
): Promise<boolean> {
	if (!isTopicOwner || !isDailyFrequency(topic.frequency) || isInspectionTopic(topic)) {
		return false
	}
	return !(await dailyTopicIdsWithinLimit(topic.ownerId)).has(topic.id)
}

/**
 * The scheduled time with its seconds dropped, which drizzle's time column always returns ("09:00:00" to "09:00").
 */
export function toScheduledTimeWithoutSeconds(scheduledTime: string): string {
	return scheduledTime.slice(0, 5)
}

/**
 * Where this topic sits in the Home topics, and the section itself for the Rank menu to show.
 * Only an admin can see it.
 */
export async function toHomeTopics(
	homeOrder: number | null,
	isAdmin: boolean,
): Promise<Pick<TopicResponse, "homeOrder" | "homeTopics">> {
	if (!isAdmin) {
		return { homeOrder: null, homeTopics: null }
	}
	return { homeOrder, homeTopics: await loadHomeTopics() }
}
