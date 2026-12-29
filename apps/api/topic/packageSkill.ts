import { isAdminRole } from "@carlnotes/contracts/enums"
import { toSkillSlug } from "@carlnotes/contracts/packageSkills"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import type { DbTransaction } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { packageSkills, skillExtractions, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { PackageRegistryError } from "@carlnotes/pipeline/inspections/packageRegistryFetch"
import { readSkillPackage } from "@carlnotes/pipeline/packageSkills/npmSkillPackage"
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

type EditorSave = Pick<UpdateTopicPayload, "visibility" | "packageSkill" | "expectedSkillVersion">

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
	if (payload.visibility !== "public" || (topic && (topic.visibility !== "public" || topic.inspectionKind))) {
		throw new SkillSaveError("Choose a public Topic that runs Scans.", 422)
	}
	// Allow a deliberate clear only on an existing public Topic.
	if (!payload.packageSkill) {
		if (!topic) {
			throw new SkillSaveError("Enter an npm package.", 422)
		}
		return
	}
	// Verify literal registry identity without installing any package.
	try {
		await readSkillPackage(payload.packageSkill.name)
	} catch (error) {
		// Distinguish a missing package from an unavailable registry.
		if (error instanceof PackageRegistryError && error.status === 404) {
			throw new SkillSaveError("That package is missing from npm.", 422)
		}
		throw new SkillSaveError("Could not verify that npm package. Please try again.", 503)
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
	if (!topic || topic.visibility !== "public" || topic.inspectionKind || payload.visibility !== "public") {
		throw new SkillSaveError("Choose a public Topic that runs Scans.", 409)
	}
	const name = payload.packageSkill?.name
	const previous = topic.packageSkill?.name
	// Permit an identical retry after a successful save.
	if (name === previous) {
		return
	}
	if (!isNew && topic.skillVersion !== payload.expectedSkillVersion) {
		throw new SkillSaveError("Package changed. Reopen the Topic to edit it.", 409)
	}
	// Order the advisory locks before touching either assignment.
	for (const key of [name, previous].filter((value): value is string => !!value).sort()) {
		await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`skill:${key}`},0))`)
	}
	// Schedule withdrawal of the previous folder.
	if (previous) {
		await transaction
			.update(packageSkills)
			.set({ topicId: null, generation: sql`generation+1` })
			.where(eq(packageSkills.name, previous))
		await queueSkillPublication(transaction, previous)
	}
	// Reject competing owners even when both requests began with an unassigned package.
	if (name) {
		await attachPackage(transaction, topicId, name)
	}
	await transaction
		.update(topics)
		.set({
			packageSkill: payload.packageSkill,
			skillVersion: topic.skillVersion + 1,
			skillContentChangedAt: new Date(),
		})
		.where(eq(topics.id, topicId))
}

async function attachPackage(transaction: DbTransaction, topicId: string, name: string): Promise<void> {
	// Preserve package history and retirement keys across reassignment.
	await transaction
		.insert(packageSkills)
		.values({ name, slug: toSkillSlug(name) })
		.onConflictDoNothing()
	// Check for a competing assignment under the package lock.
	const [current] = await transaction.select().from(packageSkills).where(eq(packageSkills.name, name)).for("update")
	if (!current || current.topicId) {
		throw new SkillSaveError("That package already has a Skill Topic.", 409)
	}
	const generation = current.generation + 1
	await transaction.update(packageSkills).set({ topicId, generation }).where(eq(packageSkills.name, name))
	// Resume only unfinished work for the same Topic.
	await transaction
		.insert(skillExtractions)
		.values({ id: `${topicId}:${name}`, topicId, name, generation, budget: 3 })
		.onConflictDoUpdate({ target: skillExtractions.id, set: { generation } })
	await queueSkillPublication(transaction, name)
}

async function queueSkillPublication(transaction: DbTransaction, name: string): Promise<void> {
	await transaction
		.insert(skillPublications)
		.values({ name })
		.onConflictDoUpdate({ target: skillPublications.name, set: { nextRun: new Date() } })
}
