import { isActiveRepository } from "@carlnotes/contracts/inspectionRepositoryChoices"
// the authorization gate
import {
	ADMIN_QUOTA,
	type BillingInterval,
	canOwnInspectionTopics,
	isOverageBillable,
	type MonthlyBudgetCutoffKind,
	type OverageBillingAccess,
	PLANS,
	type Plan,
	userBudgetCents,
	userTopicLimit,
} from "@carlnotes/contracts/plans"
import { and, count, eq, isNotNull, isNull, ne, or } from "drizzle-orm"
import { hasUserBlockBetween } from "./contentFilters"
import { canRateTopic, canRateTopicMemories } from "./findingPermissions"
import { type DbHandle, db } from "./index"
import { customerInspectionGrant } from "./inspectionExecution"
import { readRepositoryChoices } from "./inspectionRepositoryChoices"
import { isMonthlyBudgetCutoffPassed } from "./monthlyBudgetCutoffs"
import {
	decidePersonalSourcesCapability,
	hasUnconvertedPersonalSources,
	type PersonalSourcesCapability,
} from "./personalSourcesAuthority"
import {
	hasFullPodcastEpisodes,
	loadBillingAccess,
	loadTopicImageRegenerationQuota,
	loadUserAccess,
	scansToday,
	toOwnedDailyTopicFilter,
} from "./quotas"
import { monthlySpendDollars, toSpendCents } from "./recordedSpend"
import { billingSubscriptions } from "./schema/billing"
import { githubRepositoryGrants, inspectionRepositories } from "./schema/inspections"
import { topics } from "./schema/topics"
import { assertNever, canRequestTopicScan, canSeeTopic, toTopicEditRole } from "./topicPermissions"

// collection grants share the Topic permission loaders
export { memberTopicIds } from "./topicPermissions"
export { loadSubscribedTopicIds as subscribedTopicIds } from "./topicSubscriptions"

// the topic fields that every resource capability needs: identity, owner, visibility, and the team that owns it
type GatedTopic = Pick<typeof topics.$inferSelect, "id" | "ownerId" | "visibility" | "teamId"> &
	Partial<Pick<typeof topics.$inferSelect, "inspectionKind">>

// the gated capabilities that "isAllowed" decides
export type Capability =
	| PersonalSourcesCapability
	// a topic: viewing, editing, deleting, inviting, and seeing its costs and failure reasons
	| "topic:view"
	| "topic:edit"
	| "topic:delete"
	| "topic:invite"
	| "topic:viewOwnerDetails"
	// rating and creating a topic, and its scans
	| "topic:rate"
	| "topic:create"
	// rating a topic's memories, which steers what Carl remembers
	| "topicMemory:rate"
	| "scan:request"
	| "scan:manual"
	// chat, and a topic's podcast episodes
	| "chat:send"
	| "chat:persist"
	| "podcastEpisode:full"
	| "podcastEpisode:remove"
	// regenerating a topic's image, within the owner's monthly plan limit
	| "topicImage:regenerate"
	// publishing a Topic Post on a topic, and regenerating its discussion
	| "topicPost:publish"
	// changing the image of a Topic Post on a topic, which the post's author may also do
	| "topicPost:editImage"
	// reactions and comments: posting one, and deleting anyone's on the topic's social targets
	| "social:post"
	| "social:moderate"
	// featuring a topic or one of its podcast episodes to its owner's profile
	| "profile:setProfileOrder"
	// creating an inspection Topic, starting a manual Inspection, reading a Fix Prompt, and marking an Inspection
	// Finding fixed, dismissed, or restored
	| InspectionCapability
	// the admin console
	| "admin:console"
	| "admin:setRole"
	| "admin:setBudget"
	| "admin:changePlan"
	| "admin:setHomeOrder"
	| "admin:deleteUser"
	| "admin:setAdminBlock"

// the user's budget and the role helpers live in contracts, where the worker can read them
export { isAdminRole, isLeaderRole } from "@carlnotes/contracts/enums"
export { userBudgetCents } from "@carlnotes/contracts/plans"

// the user's access row and the month's spend, from the loaders that the api shares with the worker
export { loadUserAccess, monthlySpendDollars }

/**
 * Whether the user may execute a capability, optionally on a given topic.
 */
export async function isAllowed(userId: string | null, capability: Capability, topic?: GatedTopic): Promise<boolean> {
	// A revoked installation closes protected reads before plan or administrator privileges are considered.
	if (topic?.inspectionKind && capability === "topic:view") {
		// A console role alone never grants access to a private inspection.
		return !(await isInspectionAccessRevoked(topic)) && canSeeTopic(userId, topic)
	}
	// private confirmation authority belongs to its owner before administrative entitlements apply
	if (isPersonalSourcesCapability(capability)) {
		return decidePersonalSourcesCapability({ userId, capability, topic })
	}

	// a private Topic with personal sources still to convert stays closed to everyone the restriction names
	if (
		topic?.visibility === "private" &&
		isPersonalSourcesRestrictedCapability({ userId, capability, topic }) &&
		(await hasUnconvertedPersonalSources(topic.id))
	) {
		return false
	}
	// a capability the admin override does not apply to is decided by its own rule
	if (isOwnRuleCapability(capability)) {
		return decideOwnRuleCapability(userId, capability, topic)
	}

	// resolve access authority. an admin passes every entitlement and overrides topic view/edit/delete/scan authority
	const userAccess = userId ? await loadUserAccess(userId) : null
	if (userAccess?.isAdmin) {
		return true
	}

	// the chat capabilities check the sign-in status, the topic's visibility, and the user's budget
	if (capability === "chat:send" || capability === "chat:persist") {
		return decideChat(userId, capability, topic)
	}

	// a post needs a signed-in user who can see the topic, is under no admin block, and is in no user block with its owner
	if (capability === "social:post") {
		return userId && topic ? canPostOnTopic(userId, topic) : false
	}

	// everything else checks ownership, subscription, or plan
	return decideTopicCapability(userId, capability, topic)
}

// the capabilities of inspection Topics
type InspectionCapability = "inspection:create" | "inspection:start" | "fixPrompt:read" | "inspectionFinding:update"

// the capabilities that the admin override does not apply to
type OwnRuleCapability = "topic:rate" | "topicMemory:rate" | "scan:request" | "profile:setProfileOrder"

// whether a capability is decided by its own rule, before the admin override
function isOwnRuleCapability(capability: Capability): capability is OwnRuleCapability {
	const ownRuleCapabilities: Capability[] = [
		"topic:rate",
		"topicMemory:rate",
		"scan:request",
		"profile:setProfileOrder",
	]
	return ownRuleCapabilities.includes(capability)
}

// the decision for a capability that the admin override does not apply to
async function decideOwnRuleCapability(
	userId: string | null,
	capability: OwnRuleCapability,
	topic?: GatedTopic,
): Promise<boolean> {
	switch (capability) {
		// rating is a subscriber action, not an admin power, so it uses the topic rule
		case "topic:rate":
			return topic ? canRateTopic(userId, topic) : false
		// a memory's rating changes what Carl says to every reader, so only the Topic's owner and a leader of its owning
		// team rate, and an admin gets no override
		case "topicMemory:rate":
			return topic ? canRateTopicMemories(userId, topic) : false
		// Scan workers can use the same authority through their transaction
		case "scan:request":
			return canRequestTopicScan(userId, topic)
		// a profile's featured items are its person's alone, so only the topic's owner passes
		case "profile:setProfileOrder":
			return Boolean(userId) && topic?.ownerId === userId
	}
}

// the per-capability decisions for a non-admin or a signed-out visitor
async function decideTopicCapability(
	userId: string | null,
	capability: Exclude<
		Capability,
		PersonalSourcesCapability | OwnRuleCapability | "chat:send" | "chat:persist" | "social:post"
	>,
	topic?: GatedTopic,
): Promise<boolean> {
	switch (capability) {
		// admin-only capabilities already returned true above for an admin, so a non-admin is rejected
		case "admin:console":
		case "admin:setRole":
		case "admin:setBudget":
		case "admin:changePlan":
		case "admin:setHomeOrder":
		case "admin:deleteUser":
		case "admin:setAdminBlock":
			return false
		// viewing follows the topic's visibility, invite, and subscription rules
		case "topic:view":
			return topic ? canSeeTopic(userId, topic) : false
		// the topic owner and the owning team's members, while the owner is still on it. whoever may edit a topic may
		// publish a Topic Post on it and change the image of any Topic Post on it
		case "topic:edit":
		case "topicPost:publish":
		case "topicPost:editImage":
			return topic ? (await toTopicEditRole(userId, topic)) !== null : false
		// only the topic owner may delete the topic, manage its invite list, see its costs, failure reasons, and generated
		// context, or remove one of its podcast episodes
		case "topic:delete":
		case "topic:invite":
		case "topic:viewOwnerDetails":
		case "podcastEpisode:remove":
		case "social:moderate":
			return Boolean(userId) && topic?.ownerId === userId
		// creating a topic is gated by the plan's topic limit
		case "topic:create":
			return userId ? (await ownerTopicCount(userId)) < (await topicLimit(userId)) : false
		// a manual scan needs the owner to be within their daily quota
		case "scan:manual":
			return userId && topic ? (await loadManualScanAuthorization(userId, topic)).status === "allowed" : false
		// an admin or a paid plan gets full podcast episodes, and the free plan gets short podcast episodes.
		// the admin role and the plan are the topic owner's
		case "podcastEpisode:full":
			return topic ? hasFullPodcastEpisodes(topic.ownerId) : false
		// a regeneration needs regenerations left in the owner's month
		case "topicImage:regenerate":
			return userId ? (await loadTopicImageRegenerationQuota(userId)).remaining > 0 : false
		// the inspection capabilities
		case "inspection:create":
		case "inspection:start":
		case "fixPrompt:read":
		case "inspectionFinding:update":
			return decideInspectionCapability(userId, capability, topic)
		// a new capability fails to compile here
		default:
			return assertNever(capability)
	}
}

// the inspection capabilities' decisions for a non-admin or a signed-out visitor
async function decideInspectionCapability(
	userId: string | null,
	capability: InspectionCapability,
	topic?: GatedTopic,
): Promise<boolean> {
	// creating an inspection Topic needs a plan that inspects a repository. no repository is counted, because the gate
	// is asked before one is known, and the create refuses a repository past the limit itself
	if (capability === "inspection:create") {
		return userId ? hasInspectionPlan(userId) : false
	}

	// every other inspection capability needs the edit role on the Topic
	if (!topic || (await toTopicEditRole(userId, topic)) === null) {
		return false
	}

	// starting an Inspection also needs an owner whose plan inspects, while reading a Fix Prompt and updating a finding
	// do not, so an owner who left the plan keeps both
	return capability === "inspection:start" ? hasInspectionPlan(topic.ownerId) : true
}

/**
 * Whether the user may own an inspection Topic: an admin, or a user whose plan has a repository limit above 0.
 */
export async function hasInspectionPlan(
	userId: string,
	purpose: "access" | "execution" = "access",
	repositoryId?: number,
): Promise<boolean> {
	// Own-key plans need a verified execution route before any reservation or model request.
	if (purpose === "access") {
		return canOwnInspectionTopics(await loadUserAccess(userId))
	}
	const [access, [subscription]] = await Promise.all([
		loadUserAccess(userId),
		db
			.select({ payer: billingSubscriptions.inspectionPayer })
			.from(billingSubscriptions)
			.where(eq(billingSubscriptions.userId, userId)),
	])
	if (
		!canOwnInspectionTopics(access) ||
		(subscription?.payer === "customer" && !(await customerInspectionGrant(userId)))
	) {
		return false
	}
	if (access.isAdmin || repositoryId === undefined) {
		return true
	}
	return isActiveRepository(await readRepositoryChoices(userId), repositoryId)
}

/**
 * Whether a user who is not an admin already inspects as many distinct repositories as their plan allows, none of them
 * this one. The count reads the inspection Topics they own now, and one repository under two kinds counts once.
 */
export async function isOverRepositoryLimit(
	userId: string,
	githubRepositoryId: number,
	handle: DbHandle = db,
): Promise<boolean> {
	// an admin is never over the limit
	const { isAdmin, plan } = await loadUserAccess(userId, handle)
	if (isAdmin) {
		return false
	}

	// the distinct repositories of the user's inspection Topics
	const inspectedRows = await handle
		.selectDistinct({ githubRepositoryId: inspectionRepositories.githubRepositoryId })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.ownerId, userId))
	const isInspected = inspectedRows.some((inspectedRow) => inspectedRow.githubRepositoryId === githubRepositoryId)
	return !isInspected && inspectedRows.length >= PLANS[plan].repositoryLimit
}

// whether a user who is not an admin may post a reaction or a comment on one of a topic's social targets
async function canPostOnTopic(userId: string, topic: GatedTopic): Promise<boolean> {
	// an admin block stops every post, and so does a user block between the user and the topic's owner
	const { isAdminBlocked } = await loadUserAccess(userId)
	if (isAdminBlocked || !(await canSeeTopic(userId, topic))) {
		return false
	}
	return topic.ownerId === userId || !(await hasUserBlockBetween(userId, topic.ownerId))
}

// personal sources capabilities are decided before the general admin override
function isPersonalSourcesCapability(capability: Capability): capability is PersonalSourcesCapability {
	return capability.startsWith("personalSources:")
}

// moderation deletion remains possible without exposing private derived content or inviting new readers
function isPersonalSourcesRestrictedCapability({
	userId,
	capability,
	topic,
}: {
	userId: string | null
	capability: Capability
	topic: GatedTopic
}): boolean {
	// an invite is restricted for everyone, and a read, a chat, or a post for everyone but the owner
	if (capability === "topic:invite") {
		return true
	}
	return (
		topic.ownerId !== userId &&
		["topic:view", "topic:viewOwnerDetails", "chat:send", "social:post"].includes(capability)
	)
}

/**
 * Whether the user has spent their monthly budget, so the proxy would reject the model calls a scan or a chat turn makes.
 */
export async function isMonthlySpendExhausted(userId: string): Promise<boolean> {
	// sum the scan, chat, and podcast episode spend against the user's one budget
	const [userAccess, monthlySpend] = await Promise.all([loadUserAccess(userId), monthlySpendDollars(userId)])
	return toSpendCents(monthlySpend) >= userBudgetCents(userAccess)
}

/**
 * Returns the user's spend status for this cutoff kind: budget, paused, or allowed.
 */
export async function loadMonthlyBudgetCutoffStatus(
	userId: string,
	kind: MonthlyBudgetCutoffKind,
): Promise<"budget" | "paused" | "allowed"> {
	// start both checks together. each reads the user's access row and the month's spend, which load once per request
	const [isSpendExhausted, isCutoffPassed] = await Promise.all([
		isMonthlySpendExhausted(userId),
		isMonthlyBudgetCutoffPassed(userId, kind),
	])

	// a spent budget comes first, then a passed cutoff
	if (isSpendExhausted) {
		return "budget"
	}
	return isCutoffPassed ? "paused" : "allowed"
}

/**
 * The plan's topic limit for this user, which a page subtracts what used from, to display how many topics they have left to add.
 */
export async function topicLimit(userId: string): Promise<number> {
	const access = await loadUserAccess(userId)
	return access.isAdmin ? ADMIN_QUOTA : userTopicLimit(access)
}

/**
 * The number of remaining topics the user may create under the topic limit, floored at zero. Admins see the unlimited marker.
 * The limit counts the topics they own, so deleting one frees up a slot.
 */
export async function topicsRemaining(userId: string, handle?: DbHandle): Promise<number> {
	// admins bypass the topic limit so they can test freely
	const access = await loadUserAccess(userId, handle)
	if (access.isAdmin) {
		return ADMIN_QUOTA
	}

	// count every topic the user owns against their plan's limit
	return Math.max(0, userTopicLimit(access) - (await ownerTopicCount(userId, handle)))
}

/**
 * How many topics the plan allows on a daily frequency, and how many slots are still free
 * Admins get unlimited topics. A topic moved off a daily frequency gives the user their slot back.
 */
export async function loadDailyTopicQuota(userId: string): Promise<{ limit: number; remainingTopics: number }> {
	// admins bypass the daily topic limit, as they do every other quota
	const [userAccess, { billingInterval }] = await Promise.all([loadUserAccess(userId), loadBillingAccess(userId)])
	if (userAccess.isAdmin) {
		return { limit: ADMIN_QUOTA, remainingTopics: ADMIN_QUOTA }
	}

	// what the plan allows at the user's billing interval, less the topics already on a daily frequency
	const limit = PLANS[userAccess.plan].dailyTopicLimit[billingInterval]
	return { limit, remainingTopics: Math.max(0, limit - (await dailyTopicCount(userId))) }
}

// the outcome of a manual-scan authorization
export type ManualScanAuthorization =
	| { status: "forbidden" }
	| { status: "quota" }
	| { status: "allowed"; remainingScans: number; isOverage: boolean }

/**
 * Whether the user may run a manual scan on the topic right now.
 * An owner checks the daily limit, which a monthly web subscription with a card makes soft with extra scans billed
 * as overage.
 * Admins bypass the limit.
 */
export async function loadManualScanAuthorization(userId: string, topic: GatedTopic): Promise<ManualScanAuthorization> {
	// load the user's access, today's scan count, and whether they can be billed, then authorize
	const userAccess = await loadUserAccess(userId)
	const [scansUsedToday, billingAccess] = await Promise.all([scansToday(userId), loadBillingAccess(userId)])
	return authorizeManualScan({
		isAdmin: userAccess.isAdmin,
		plan: userAccess.plan,
		isTopicOwner: topic.ownerId === userId,
		scansUsedToday,
		...billingAccess,
	})
}

// the outcome of a daily-frequency authorization. a rejection includes the limit, so the message can show the number
export type DailyFrequencyAuthorization = { status: "allowed" } | { status: "quota"; limit: number }

/**
 * Whether the user may put one more topic on a daily frequency, based on their plan's daily topic limit.
 */
export async function loadDailyFrequencyAuthorization(
	userId: string,
	handle?: DbHandle,
): Promise<DailyFrequencyAuthorization> {
	const [userAccess, { billingInterval }, dailyTopicsUsed] = await Promise.all([
		loadUserAccess(userId, handle),
		loadBillingAccess(userId, handle),
		dailyTopicCount(userId, handle),
	])
	return authorizeDailyFrequency({
		isAdmin: userAccess.isAdmin,
		plan: userAccess.plan,
		billingInterval,
		dailyTopicsUsed,
	})
		? { status: "allowed" }
		: { status: "quota", limit: PLANS[userAccess.plan].dailyTopicLimit[billingInterval] }
}

/**
 * Whether one more daily-frequency topic is allowed.
 * An admin bypasses the limit. Everyone else fits under their plan's limit for their billing interval.
 */
export function authorizeDailyFrequency({
	isAdmin,
	plan,
	billingInterval,
	dailyTopicsUsed,
}: {
	isAdmin: boolean
	plan: Plan
	billingInterval: BillingInterval
	dailyTopicsUsed: number
}): boolean {
	return isAdmin || dailyTopicsUsed < PLANS[plan].dailyTopicLimit[billingInterval]
}

/**
 * Whether a manual scan is allowed, from values the caller already loaded.
 * An owner or an admin may scan. An owner checks the daily limit, which a monthly web subscription with a card makes
 * soft with extra scans billed as overage. Admins bypass the limit.
 */
export function authorizeManualScan({
	isAdmin,
	plan,
	isTopicOwner,
	scansUsedToday,
	...billingAccess
}: OverageBillingAccess & {
	isAdmin: boolean
	plan: Plan
	isTopicOwner: boolean
	scansUsedToday: number
}): ManualScanAuthorization {
	// only the owner or an admin may run a manual scan on the topic
	if (!isAdmin && !isTopicOwner) {
		return { status: "forbidden" }
	}

	// an admin bypasses the daily scan limit entirely
	if (isAdmin) {
		return { status: "allowed", remainingScans: ADMIN_QUOTA, isOverage: false }
	}

	// at or past the daily scan limit, a subscription that bills overage allows the scan as billed overage
	const dailyScanLimit = PLANS[plan].dailyScanLimit[billingAccess.billingInterval]
	if (scansUsedToday >= dailyScanLimit) {
		return isOverageBillable(billingAccess)
			? { status: "allowed", remainingScans: 0, isOverage: true }
			: { status: "quota" }
	}
	return { status: "allowed", remainingScans: dailyScanLimit - scansUsedToday - 1, isOverage: false }
}

// every chat capability needs a signed-in user. sending a chat needs a visible topic and budget left
async function decideChat(
	userId: string | null,
	capability: "chat:send" | "chat:persist",
	topic?: GatedTopic,
): Promise<boolean> {
	// a signed-out visitor gets no capabilities
	if (!userId) {
		return false
	}

	// saving history requires an account
	if (capability === "chat:persist") {
		return true
	}

	// sending checks visibility and budget
	if (!topic || !(await canSeeTopic(userId, topic))) {
		return false
	}
	return !(await isMonthlySpendExhausted(userId))
}

// how many topics the user owns
async function ownerTopicCount(userId: string, handle: DbHandle = db): Promise<number> {
	const [topicCountRow] = await handle.select({ count: count() }).from(topics).where(eq(topics.ownerId, userId))
	return topicCountRow?.count ?? 0
}

// how many topics the user has on a daily frequency
async function dailyTopicCount(userId: string, handle: DbHandle = db): Promise<number> {
	const [topicCountRow] = await handle.select({ count: count() }).from(topics).where(toOwnedDailyTopicFilter(userId))
	return topicCountRow?.count ?? 0
}

async function isInspectionAccessRevoked(topic: GatedTopic): Promise<boolean> {
	const grant = githubRepositoryGrants
	const repository = inspectionRepositories
	const [unavailable] = await db
		.select({ topicId: repository.topicId })
		.from(repository)
		.leftJoin(
			grant,
			and(
				eq(grant.id, repository.githubGrantId),
				eq(grant.ownerId, repository.ownerId),
				eq(grant.githubRepositoryId, repository.githubRepositoryId),
			),
		)
		.where(
			and(
				eq(repository.topicId, topic.id),
				or(
					and(isNotNull(repository.githubGrantId), or(isNull(grant.id), isNotNull(grant.revokedAt))),
					and(
						ne(repository.repositoryVisibility, "public"),
						or(
							isNull(repository.githubGrantId),
							topic.visibility !== "private" ? eq(repository.topicId, topic.id) : undefined,
						),
					),
				),
			),
		)
	return !!unavailable
}
