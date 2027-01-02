// what a user's plan allows: inspection Topics, the frequency of Inspections and the number of repositories
import type { InspectionKind, ScheduledInspectionFrequency } from "@carlnotes/contracts/enums"
import { isActiveRepository } from "@carlnotes/contracts/inspectionRepositoryChoices"
import {
	canOwnInspectionTopics,
	canScheduleWeeklyInspections,
	canStartInspectionsOnPush,
	PLANS,
} from "@carlnotes/contracts/plans"
import { eq, inArray } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { customerInspectionGrant } from "./inspectionBillingPin"
import { readRepositoryChoices, readRepositoryChoicesByOwner } from "./inspectionRepositoryChoices"
import { loadUserAccess, loadUserAccessByUserId } from "./quotas"
import { billingSubscriptions } from "./schema/billing"
import { inspectionRepositories } from "./schema/inspectionRepositories"

/**
 * Returns the frequency that a schedule saves.
 * It is the requested frequency if the owner's plan allows it, or else the most frequent one that the plan allows.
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

	// read the owner's plan through the caller's transaction
	// a push that the plan doesn't allow saves as weekly or monthly
	const { plan, isAdmin } = await loadUserAccess(ownerId, transaction)
	if (requestedFrequency === "push" && canStartInspectionsOnPush(plan, true, isAdmin)) {
		return "push"
	}
	return canScheduleWeeklyInspections(plan, inspectionKind, false) ? "weekly" : "monthly"
}

type InspectionPlanOptions = {
	inspectionKind?: InspectionKind
	// the model on the user's own key that a paused or finished Inspection started with
	pinnedModelId?: string | null
	handle?: DbHandle
}

/**
 * Returns true if the user's plan allows an inspection Topic.
 * An execution also needs a model on the customer's own key if the customer pays, and an active repository.
 */
export async function hasInspectionPlan(
	userId: string,
	planCheckPurpose: "access" | "execution" = "access",
	githubRepositoryId?: number,
	{ inspectionKind = "performance", pinnedModelId, handle = db }: InspectionPlanOptions = {},
): Promise<boolean> {
	// Own-key plans need a verified execution route before any reservation or model request.
	if (planCheckPurpose === "access") {
		return canOwnInspectionTopics(await loadUserAccess(userId, handle))
	}
	const [userAccess, [billingSubscription]] = await Promise.all([
		loadUserAccess(userId, handle),
		handle
			.select({ inspectionPayer: billingSubscriptions.inspectionPayer })
			.from(billingSubscriptions)
			.where(eq(billingSubscriptions.userId, userId)),
	])
	// check plan and payer eligibility
	if (
		!canOwnInspectionTopics(userAccess) ||
		(billingSubscription?.inspectionPayer === "customer" &&
			!(await customerInspectionGrant(userId, handle, inspectionKind, { pinnedModelId })))
	) {
		return false
	}
	// check the repository if the caller names one. an admin has no repository limit
	if (userAccess.isAdmin || githubRepositoryId === undefined) {
		return true
	}
	return isActiveRepository(await readRepositoryChoices(userId, handle), githubRepositoryId)
}

/**
 * Returns true if the plans cover an Inspection. The plan of the Topic's owner has to cover the repository, and the
 * plan of another billed user has to include Inspections.
 */
export async function isInspectionCoveredByPlans({
	topicOwnerId,
	billedUserId,
	githubRepositoryId,
	...planOptions
}: InspectionPlanOptions & {
	topicOwnerId: string
	billedUserId: string
	githubRepositoryId?: number
}): Promise<boolean> {
	return (
		(await hasInspectionPlan(topicOwnerId, "execution", githubRepositoryId, planOptions)) &&
		(billedUserId === topicOwnerId || hasInspectionPlan(billedUserId, "access", undefined, planOptions))
	)
}

/**
 * Returns true if a new repository would exceed the user's repository limit.
 * It counts the distinct repositories of the inspection Topics that the user owns now. An admin has no limit.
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
	const inspectedRepositoryRows = await handle
		.selectDistinct({ githubRepositoryId: inspectionRepositories.githubRepositoryId })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.ownerId, userId))
	const isRepositoryInspected = inspectedRepositoryRows.some(
		(inspectedRepositoryRow) => inspectedRepositoryRow.githubRepositoryId === githubRepositoryId,
	)
	return !isRepositoryInspected && inspectedRepositoryRows.length >= PLANS[plan].repositoryLimit
}

// A scheduled Inspection's owner, payer and choice of repository determine eligibility before the live start check.
type ScheduledRepository = Pick<
	typeof inspectionRepositories.$inferSelect,
	"ownerId" | "topicId" | "githubRepositoryId" | "inspectionKind"
>

export async function loadEligibleInspectionTopicIds(repositories: ScheduledRepository[]): Promise<Set<string>> {
	// Read each owner's plan, payer and repository choices once for this sweep.
	if (!repositories.length) {
		return new Set()
	}
	const ownerIds = [...new Set(repositories.map((row) => row.ownerId))]
	// Load the three independent inputs together.
	const [accessByOwner, payers, choicesByOwner] = await Promise.all([
		loadUserAccessByUserId(ownerIds),
		db
			.select({ userId: billingSubscriptions.userId, payer: billingSubscriptions.inspectionPayer })
			.from(billingSubscriptions)
			.where(inArray(billingSubscriptions.userId, ownerIds)),
		readRepositoryChoicesByOwner(ownerIds),
	])

	// Keep only the grant decision in memory, scoped to this owner and Inspection kind.
	const customerIds = new Set(payers.filter((row) => row.payer === "customer").map((row) => row.userId))
	const eligibleTopicIds = new Set<string>()
	for (const [ownerId, ownerRepositories] of Map.groupBy(repositories, (row) => row.ownerId)) {
		const access = accessByOwner.get(ownerId)
		if (!access || !canOwnInspectionTopics(access)) {
			continue
		}

		// Apply the same repository limit across every kind.
		const choices = { limit: PLANS[access.plan].repositoryLimit, repositories: choicesByOwner.get(ownerId) ?? [] }
		const activeRepositories = ownerRepositories.filter(
			(row) => access.isAdmin || isActiveRepository(choices, row.githubRepositoryId),
		)
		// Check the grant before scheduling a customer repository.
		const eligibleRepositories = customerIds.has(ownerId)
			? await loadGrantedRepositories(ownerId, activeRepositories)
			: activeRepositories
		// Deduplicate the Topics that share a repository.
		for (const { topicId } of eligibleRepositories) {
			eligibleTopicIds.add(topicId)
		}
	}
	return eligibleTopicIds
}

// Verify a customer grant once per owner and kind, including for admins.
async function loadGrantedRepositories(
	ownerId: string,
	repositories: ScheduledRepository[],
): Promise<ScheduledRepository[]> {
	// Include every active repository of each verified kind.
	const eligibleRepositories: ScheduledRepository[] = []
	for (const [kind, group] of Map.groupBy(repositories, (row) => row.inspectionKind)) {
		if (await customerInspectionGrant(ownerId, db, kind)) {
			eligibleRepositories.push(...group)
		}
	}
	return eligibleRepositories
}
