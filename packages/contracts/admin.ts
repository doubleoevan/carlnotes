import type { SkillRegistry } from "./packageSkills"
// the admin console contracts: its user, team, and topic subscriber rows, its totals, the mobile minimum versions, the
// daily spend cutoffs with their settings, and the Inspections section's weeks

import { z } from "zod"
import type { OwnerTopic } from "./activity"
import type { CardsPagePosition } from "./cardPages"
import type { MobilePlatform } from "./clientTelemetry"
import type { InspectionKind } from "./enums"
import type { InspectionStatus, InspectionTrigger } from "./inspections"
import type { Plan } from "./plans"

export const retireSkillEntryPayload = z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/) })

// one platform's stored minimum app version, with when it was saved and by whom. the username is null once the
// saver's account closed
export type MobileMinimumVersionRow = {
	platform: MobilePlatform
	minimumVersion: string
	updatedAt: string
	updatedByUsername: string | null
}

// an admin-console user row: the user's status plus their attributed storage and month-to-date variable cost
export type AdminUserRow = {
	id: string
	email: string
	username: string
	// where the avatar comes from. oauth provider, uploaded by user, or generated username initials
	avatarSource: string
	avatarVersion: string | null
	role: string
	// whether an admin blocked the user from reactions and comments everywhere
	isAdminBlocked: boolean
	plan: Plan
	createdAt: string
	// when they last signed in, null until they sign in again
	lastLoginAt: string | null
	topicCount: number
	// how many teams the user actively belongs to, opening the table row's teams subtable
	teamCount: number
	// attributed storage in bytes over globally-deduplicated Resources
	attributedBytes: number
	// month-to-date variable cost in cents. null if the proxy is unreachable
	monthVariableCostCents: number | null
	// the app's own month-to-date totals in cents, split by what produced them
	scanSpendCents: number
	chatSpendCents: number
	// the Inspections that the user pays for
	inspectionSpendCents: number
	// the per-user override in cents (null means the plan value), and the resulting monthly budget
	budgetOverrideCents: number | null
	budgetCents: number
}

// an admin-console topic subscriber row: the user's account, their subscription, and the topic's emails to them
export type AdminTopicSubscriberRow = {
	userId: string
	username: string
	avatarVersion: string | null
	email: string
	plan: Plan
	signedUpAt: string
	// when they last signed in, null until they sign in again
	lastLoginAt: string | null
	subscribedAt: string
	isEmailEnabled: boolean
	emailCount: number
	// when the topic last emailed them, null if an email was never sent
	lastEmailedAt: string | null
}

// an admin-console team row: the team's status, who leads it, and month-to-date spend on its topics
export type AdminTeamRow = {
	teamId: string
	name: string
	isPublic: boolean
	createdAt: string
	// the version of its own uploaded image, or null for the initials and tint drawn from its name and id
	avatarVersion: string | null
	memberCount: number
	topicCount: number
	// month-to-date spend in cents across the team's topics, split by what produced it
	scanSpendCents: number
	chatSpendCents: number
}

// the admin-console totals: platform-wide storage and variable cost, net web revenue, and the derived contribution
export type AdminTotals = {
	attributedBytes: number
	monthVariableCostCents: number
	// the web billing provider's reporting/balance figure that already nets refunds, proration, and fees. null if unavailable
	netRevenueCents: number | null
	// net revenue minus tracked variable cost and an optional fixed cost
	contributionCents: number | null
}

// the kinds of free spending a daily spend cutoff pauses: a free user's repeat podcast episodes, their scheduled scans,
// and their chat with carl
export type DailySpendCutoffKind = "podcastEpisodes" | "scheduledScans" | "chat"

// the spend controls in effect: each daily spend cutoff in cents, how many waiting scans one sweep starts, how many
// signups in an hour send an alert, how many generated images one film may draw, and the switches
export type SpendControlSettings = {
	podcastEpisodesCutoffCents: number
	scheduledScansCutoffCents: number
	chatCutoffCents: number
	firstScanDispatchLimit: number
	hourlySignupAlertCount: number
	generatedChapterImageLimit: number
	// whether an unverified password account's first and manual scans wait for the first scan dispatch limit, and its
	// chat and voice requests are rejected
	isUnverifiedFirstScanLimitOn: boolean
	// whether a Scan records no new podcast episode, and whether a new podcast episode starts no film
	isPodcastEpisodeRecordingPaused: boolean
	isTopicVideoRenderingPaused: boolean
	// whether the home's card sections hold only the items an admin featured
	isHomeFeaturedOnly: boolean
}

// one numeric spend control on the admin console: the value in effect, its default, and whether an override replaced it
export type AdminSpendControlSetting = { value: number; defaultValue: number; isOverridden: boolean }

// the parts of the worst case free-plan spend for the UTC month: the sum of the free users' monthly budgets in cents,
// and the signups of each of the past 30 days, today's first
export type WorstCaseMonthlySpend = { freeUserBudgetCents: number; dailySignupCounts: number[] }

// the admin console's daily spend card: today's free-plan spend, the worst case monthly spend, each cutoff and
// whether it is passed, the first scan dispatch limit with how many scans wait for it, the signup alert with the past
// hour's signups, the generated chapter image limit, the switches, and the last save
export type AdminDailySpendCutoffs = {
	// the spend so far today and the worst case for the month
	freePlanSpendCents: number
	worstCaseMonthlySpend: WorstCaseMonthlySpend
	// the settings with what each one counts
	cutoffs: (AdminSpendControlSetting & { kind: DailySpendCutoffKind; isPassed: boolean })[]
	firstScanDispatchLimit: AdminSpendControlSetting
	waitingScanCount: number
	hourlySignupAlertCount: AdminSpendControlSetting
	hourlySignupCount: number
	generatedChapterImageLimit: AdminSpendControlSetting
	// the unverified accounts switch, the two pauses, and the featured-only home
	isUnverifiedFirstScanLimitOn: boolean
	isPodcastEpisodeRecordingPaused: boolean
	isTopicVideoRenderingPaused: boolean
	isHomeFeaturedOnly: boolean
	// when the overrides were last saved and by whom. both are null before the first save, and the username is null
	// once the saver's account closed
	updatedAt: string | null
	updatedByUsername: string | null
}

// one row of the Inspections section: an inspection kind's UTC week, which starts on Monday at 00:00 UTC
export type AdminInspectionWeekRow = {
	measurements?: { name: string; mean: number; samples: number }[]
	// the week's Monday as its ISO date
	weekStart: string
	inspectionKind: InspectionKind
	// the Inspections started that week, and their cost
	inspectionCount: number
	costCents: number
	// of the Inspection Findings first reported that week, the share now dismissed as a false positive. null for a week
	// with no finding first reported
	falsePositiveShare: number | null
	// of the same findings, the share an Inspection now has as fixed. null for a week with no finding first reported
	confirmedFixedShare: number | null
}

// The repository and the pinned evidence an administrator can read for one inspection.
export type AdminInspectionContext = {
	githubOwner: string
	githubName: string
	modulePaths: string[] | null
	commitSha: string | null
	commitSubject: string | null
}

// A single inspection's cost survives a deleted Topic. Show a title only when the reader has access to the Topic and repository.
export type AdminInspectionRow = {
	id: string
	topicName: string | null
	startedAt: string
	trigger: InspectionTrigger
	// how much of the repository it read, where it ended, and its cost in cents
	readMode: "full" | "incremental"
	status: InspectionStatus | "stopped"
	costCents: number
}

// one page of a week's Inspections, newest first, and the cursor of the next page, null after the last
export type AdminInspectionPage = { inspections: AdminInspectionRow[]; nextCursor: string | null }

// Describe a published entry, coverage outcome or pending pull request.
export type AdminSkillRow = {
	registry: SkillRegistry
	id: string
	name: string
	api: string
	reason: string
	digest: string | null
	pr: number | null
}

// Break package-name ties by source and stable identity, including historical failures.
export const adminSkillCursor = z.object({
	label: z.string(),
	source: z.number().int().min(0).max(2),
	id: z.string(),
	revision: z.string(),
})
export type AdminSkillCursor = z.infer<typeof adminSkillCursor>
export type AdminSkillPage = { skillRows: AdminSkillRow[]; skillRowCount: number; nextSkillCursor: string | null }

// the admin-console payload: the users and teams tables with the totals summary, and the Inspections section's weeks,
// newest first
export type AdminConsoleResponse = {
	skillRows?: AdminSkillRow[]
	skillRowCount?: number
	nextSkillCursor?: string | null
	userTotals: AdminUserTotals
	teamTotals: AdminTeamTotals
	planCounts: number[]
	blockedUserCount: number
	users: AdminUserRow[]
	teams: AdminTeamRow[]
	// the cost totals, the mobile minimum versions, the daily spend cutoffs, and the Inspections section's weeks
	totals: AdminTotals
	mobileMinimumVersions: MobileMinimumVersionRow[]
	dailySpendCutoffs: AdminDailySpendCutoffs
	inspectionWeeks: AdminInspectionWeekRow[]
}

// the users table's totals summary: its counts, then this month's spend and the budgets
export type AdminUserTotals = {
	userCount: number
	adminCount: number
	paidUserCount: number
	topicCount: number
	teamCount: number
	attributedBytes: number
	// this month's spend and the budgets in cents, and how many users have a budget override
	scanSpendCents: number
	chatSpendCents: number
	inspectionSpendCents: number
	monthVariableCostCents: number
	budgetCents: number
	budgetOverrideCount: number
}

// one page of a team's topics in the admin table's expandable row, with where the page sits
export type AdminTeamTopicsPage = { topics: OwnerTopic[] } & CardsPagePosition

// the teams table's totals summary
export type AdminTeamTotals = {
	teamCount: number
	publicCount: number
	memberCount: number
	topicCount: number
	scanSpendCents: number
	chatSpendCents: number
}

// the query of an admin's user search. after is the last user id of the page before
// search is a part of the user's email or username
export const userSearchQuery = z.object({
	after: z.string().min(1).max(128).optional(),
	role: z.enum(["admin", "user"]).optional(),
	search: z.string().trim().max(128).optional(),
})

// a user as an admin's user search shows them
const searchedUser = z.object({
	id: z.string(),
	username: z.string(),
	email: z.string(),
	role: z.string(),
	avatarVersion: z.string().nullable(),
})
export type SearchedUser = z.infer<typeof searchedUser>

// one page of the found users in id order. userPageCursor is null on the last page
export const userSearchPage = z.object({ users: z.array(searchedUser), userPageCursor: z.string().nullable() })
export type UserSearchPage = z.infer<typeof userSearchPage>

// a topic's subscriber totals across every page: how many subscribe, how many receive its emails, and the emails sent
export type AdminTopicSubscriberTotals = { rowCount: number; emailOnCount: number; totalEmailCount: number }

// one page of a topic's subscribers in the order the table sorts by, and the totals, which the default order's first
// page alone reads
export type AdminTopicSubscriberPage = {
	subscribers: AdminTopicSubscriberRow[]
	totals: AdminTopicSubscriberTotals | null
}
