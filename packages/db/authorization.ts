import type { InspectionKind, ScheduledInspectionFrequency } from "@carlnotes/contracts/enums"
import { isActiveRepository } from "@carlnotes/contracts/inspectionRepositoryChoices"
import {
	canOwnInspectionTopics,
	canScheduleWeeklyInspections,
	canStartInspectionsOnPush,
	PLANS,
} from "@carlnotes/contracts/plans"
import { eq } from "drizzle-orm"
import { hasUserBlockBetween } from "./contentFilters"
import { canRateTopic, canRateTopicMemories } from "./findingPermissions"
import { type DbHandle, db } from "./index"
import { customerInspectionGrant } from "./inspectionExecution"
import { readRepositoryChoices } from "./inspectionRepositoryChoices"
import {
	decidePersonalSourcesCapability,
	hasUnconvertedPersonalSources,
	type PersonalSourcesCapability,
} from "./personalSourcesAuthority"
import { hasFullPodcastEpisodes, loadTopicImageRegenerationQuota, loadUserAccess } from "./quotas"
import { monthlySpendDollars } from "./recordedSpend"
import { billingSubscriptions } from "./schema/billing"
import { inspectionRepositories } from "./schema/inspections"
import type { topics } from "./schema/topics"
import { assertNever, canRequestTopicScan, canSeeTopic, toTopicEditRole } from "./topicPermissions"
import { isMonthlySpendExhausted, loadManualScanAuthorization, topicsRemaining } from "./topicScanAuthorization"
import { isInspectionAccessRevoked } from "./topicViewAccess"

// collection grants share the Topic permission loaders
export { memberTopicIds } from "./topicPermissions"
export {
	authorizeDailyFrequency,
	authorizeManualScan,
	isMonthlySpendExhausted,
	loadDailyFrequencyAuthorization,
	loadDailyTopicQuota,
	loadManualScanAuthorization,
	loadMonthlyBudgetCutoffStatus,
	topicLimit,
	topicsRemaining,
} from "./topicScanAuthorization"
export { loadSubscribedTopicIds as subscribedTopicIds } from "./topicSubscriptions"
export { loadViewableNonPublicTopicIds } from "./topicViewAccess"

// the topic fields that every resource capability needs: identity, owner, visibility, and the team that owns it
export type GatedTopic = Pick<typeof topics.$inferSelect, "id" | "ownerId" | "visibility" | "teamId"> &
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
			return userId ? (await topicsRemaining(userId)) > 0 : false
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
 * Returns the frequency a schedule chosen by the owner or a team editor saves: a push on Enterprise Scale or for an admin,
 * which runs on a push only while the GitHub App is installed, weekly where the owner's plan allows it, and monthly otherwise.
 */
export async function resolveScheduledInspectionFrequency(
	ownerId: string,
	inspectionKind: InspectionKind,
	requestedFrequency: ScheduledInspectionFrequency | null = "monthly",
	transaction?: DbHandle,
): Promise<ScheduledInspectionFrequency> {
	// a monthly choice saves as it is
	if (requestedFrequency === "monthly" || requestedFrequency === null) {
		return "monthly"
	}

	// share the editor’s transaction so a plan lookup needs no second connection. a push off Enterprise Scale saves
	// the weekly choice instead
	const { plan, isAdmin } = await loadUserAccess(ownerId, transaction)
	if (requestedFrequency === "push" && canStartInspectionsOnPush(plan, true, isAdmin)) {
		return "push"
	}
	return canScheduleWeeklyInspections(plan, inspectionKind, false) ? "weekly" : "monthly"
}

/**
 * Whether the user may own an inspection Topic: an admin, or a user whose plan has a repository limit above 0.
 */
export async function hasInspectionPlan(
	userId: string,
	purpose: "access" | "execution" = "access",
	repositoryId?: number,
	inspectionKind: import("@carlnotes/contracts/enums").InspectionKind = "performance",
	handle: DbHandle = db,
): Promise<boolean> {
	// Own-key plans need a verified execution route before any reservation or model request.
	if (purpose === "access") {
		return canOwnInspectionTopics(await loadUserAccess(userId, handle))
	}
	const [access, [subscription]] = await Promise.all([
		loadUserAccess(userId, handle),
		handle
			.select({ payer: billingSubscriptions.inspectionPayer })
			.from(billingSubscriptions)
			.where(eq(billingSubscriptions.userId, userId)),
	])
	// check plan and payer eligibility
	if (
		!canOwnInspectionTopics(access) ||
		(subscription?.payer === "customer" && !(await customerInspectionGrant(userId, handle, inspectionKind)))
	) {
		return false
	}
	// apply the repository limit when required
	if (access.isAdmin || repositoryId === undefined) {
		return true
	}
	return isActiveRepository(await readRepositoryChoices(userId, handle), repositoryId)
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
