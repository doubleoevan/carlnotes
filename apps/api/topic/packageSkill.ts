import { isAdminRole } from "@carlnotes/contracts/enums"
import {
	canonicalSkillPackage,
	enabledSkillRegistries,
	skillPackageKey,
	toSkillSlug,
} from "@carlnotes/contracts/packageSkills"
import { isFixedTopicSetting } from "@carlnotes/contracts/topicKinds"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import type { DbTransaction } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { packageSkills, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { isUnknownPackageError } from "@carlnotes/pipeline/inspections/packageRegistryFetch"
import { scheduleSkillGuide } from "@carlnotes/pipeline/packageSkills/refreshSkillGuides"
import { readSkillPackage } from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import { startSkillExtractions } from "@carlnotes/pipeline/packageSkills/startSkillExtractions"
import { reportError } from "@carlnotes/server/monitoring"
import { eq, sql } from "drizzle-orm"

class SkillSaveError extends Error {
	constructor(
		message: string,
		readonly code: 403 | 409 | 422 | 503,
	) {
		super(message)
	}
}

/**
 * Translate only known rejections after the transaction rolls back.
 */
export function skillSaveFailure(error: unknown): {
	status: "skillRejected"
	code: 403 | 409 | 422 | 503
	message: string
} {
	if (!(error instanceof SkillSaveError)) {
		throw error
	}
	return { status: "skillRejected", code: error.code, message: error.message }
}

// the refusal of a package on a Topic that can't have one
const TOPIC_CANNOT_HAVE_PACKAGE_REFUSAL = "Choose a public Topic that can have a package."

type EditorSave = Pick<UpdateTopicPayload, "visibility" | "packageSkill" | "expectedSkillVersion">

// whether a save may change the package: the Topic is public, stays public, and is of a kind that can have a package
function canSavePackage(topic: typeof topics.$inferSelect, topicPayload: EditorSave): boolean {
	return (
		topic.visibility === "public" && topicPayload.visibility === "public" && !isFixedTopicSetting(topic, "packageSkill")
	)
}

/**
 * Check role and visibility before contacting the registry.
 */
export async function verifySkillSave(
	userId: string,
	payload: EditorSave,
	topic?: typeof topics.$inferSelect,
): Promise<void> {
	if (payload.packageSkill === undefined) {
		return
	}
	if (!(await isAllowed(userId, "admin:console"))) {
		throw new SkillSaveError("Only an admin can change Package.", 403)
	}
	// Require a separate public edit on conversion.
	if (topic ? !canSavePackage(topic, payload) : payload.visibility !== "public") {
		throw new SkillSaveError(TOPIC_CANNOT_HAVE_PACKAGE_REFUSAL, 422)
	}
	// Allow a deliberate clear only on an existing public Topic.
	if (!payload.packageSkill) {
		if (!topic) {
			throw new SkillSaveError("Enter a package.", 422)
		}
		return
	}
	// Verify literal registry identity without installing any package.
	if (!enabledSkillRegistries.includes(payload.packageSkill.registry)) {
		throw new SkillSaveError("This package language is not available.", 422)
	}
	try {
		await readSkillPackage(skillPackageKey(payload.packageSkill))
	} catch (error) {
		// Distinguish a missing package from an unavailable registry.
		if (isUnknownPackageError(error)) {
			throw new SkillSaveError("That package is missing from this registry.", 422)
		}
		throw new SkillSaveError("Could not verify that package. Please try again.", 503)
	}
}

/**
 * Serialize all visibility paths against package edits.
 */
export async function canSetSkillVisibility(
	transaction: DbTransaction,
	topicId: string,
	visibility?: string,
): Promise<boolean> {
	if (!visibility || visibility === "public") {
		return true
	}
	const [row] = await transaction.select().from(topics).where(eq(topics.id, topicId)).for("update")
	return !!row && !row.packageSkill
}

/**
 * Save the mark inside the Topic transaction, before starting a Scan or sending invitations.
 */
export async function savePackageSkill(
	transaction: DbTransaction,
	topicId: string,
	userId: string,
	payload: EditorSave,
	isNew = false,
): Promise<void> {
	if (!(await canSetSkillVisibility(transaction, topicId, payload.visibility))) {
		throw new SkillSaveError("Clear Package before changing visibility.", 409)
	}
	if (payload.packageSkill === undefined) {
		return
	}
	// Check current role and row after waiting for concurrent editors.
	const [actor] = await transaction.select({ role: users.role }).from(users).where(eq(users.id, userId)).for("share")
	if (!isAdminRole(actor?.role)) {
		throw new SkillSaveError("Only an admin can change Package.", 403)
	}
	// Lock the Topic and validate the actual stored audience.
	const [topic] = await transaction.select().from(topics).where(eq(topics.id, topicId)).for("update")
	if (!topic || !canSavePackage(topic, payload)) {
		throw new SkillSaveError(TOPIC_CANNOT_HAVE_PACKAGE_REFUSAL, 409)
	}
	const packageKey = payload.packageSkill ? skillPackageKey(payload.packageSkill) : undefined
	const previousPackageKey = topic.packageSkill ? skillPackageKey(topic.packageSkill) : undefined
	// Permit an identical retry after a successful save.
	if (packageKey === previousPackageKey) {
		return
	}
	if (!isNew && topic.skillVersion !== payload.expectedSkillVersion) {
		throw new SkillSaveError("Package changed. Reopen the Topic to edit it.", 409)
	}
	// Order the advisory locks before touching either assignment.
	for (const key of [packageKey, previousPackageKey].filter((value): value is string => !!value).sort()) {
		await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`skill:${key}`},0))`)
	}
	// Schedule withdrawal of the previous folder.
	if (previousPackageKey) {
		await transaction
			.update(packageSkills)
			.set({ topicId: null, generation: sql`generation+1` })
			.where(eq(packageSkills.name, previousPackageKey))
		await queueSkillPublication(transaction, previousPackageKey)
	}
	// Reject competing owners even when both requests began with an unassigned package.
	if (packageKey) {
		await attachPackage(transaction, topicId, packageKey)
	}
	await transaction
		.update(topics)
		.set({
			topicKind: payload.packageSkill ? "skill" : "topic",
			packageSkill: payload.packageSkill ? canonicalSkillPackage(payload.packageSkill) : null,
			skillVersion: topic.skillVersion + 1,
			skillContentChangedAt: new Date(),
		})
		.where(eq(topics.id, topicId))
}

/**
 * Starts reading the guide of a package once its save is committed, without delaying the response. The sweep starts a
 * guide whose start fails here.
 */
export function startSkillGuide(topicId: string, { packageSkill }: EditorSave): void {
	if (!packageSkill) {
		return
	}

	// report a job that could not be read. a job that could not start is reported where it starts
	startSkillExtractions(topicId).catch((error) => {
		console.error(`could not start the Skill guide for topic ${topicId}`, error)
		reportError(error, "worker", { operation: "skillEntries", topicId })
	})
}

async function attachPackage(transaction: DbTransaction, topicId: string, packageKey: string): Promise<void> {
	// Preserve package history and retirement keys across reassignment.
	await transaction
		.insert(packageSkills)
		.values({ name: packageKey, slug: toSkillSlug(packageKey) })
		.onConflictDoNothing()
	// Check for a competing assignment under the package lock.
	const [currentAssignment] = await transaction
		.select()
		.from(packageSkills)
		.where(eq(packageSkills.name, packageKey))
		.for("update")
	if (!currentAssignment) {
		throw new SkillSaveError("Another package already uses this Skill folder.", 409)
	}
	// Distinguish a folder collision from an existing assignment.
	if (currentAssignment.topicId) {
		throw new SkillSaveError("That package already has a Skill Topic.", 409)
	}
	const generation = currentAssignment.generation + 1
	await transaction.update(packageSkills).set({ topicId, generation }).where(eq(packageSkills.name, packageKey))
	// Resume any unfinished calls without charging for this writer version twice.
	await scheduleSkillGuide(transaction, topicId, packageKey, generation)
	await queueSkillPublication(transaction, packageKey)
}

async function queueSkillPublication(transaction: DbTransaction, packageKey: string): Promise<void> {
	await transaction
		.insert(skillPublications)
		.values({ name: packageKey })
		.onConflictDoUpdate({ target: skillPublications.name, set: { nextRun: new Date() } })
}
