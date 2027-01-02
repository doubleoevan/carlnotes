import type { InspectionKind } from "@carlnotes/contracts/enums"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { eq } from "drizzle-orm"
import {
	type InspectionCheckpoint,
	type StoredCheckpointOptions,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"

export const isIsolatedInspectionDatabase =
	Bun.env.INSPECTION_TEST_DATABASE === "isolated" &&
	Bun.env.DATABASE_WS_PROXY?.startsWith("127.0.0.1:") &&
	Bun.env.NODE_ENV !== "production"
export const INSPECTION_FIXTURE_COMMIT_SHA = "215ebd3".padEnd(40, "0")

/** Returns a checkpoint with duplicate evidence to verify fingerprint deduplication. */
export function toInspectionCheckpointFixture(kind: InspectionKind, step: number): InspectionCheckpoint {
	const findingPass = toFreshInspectionFindingPass(45)
	const findingType = INSPECTION_KINDS[kind].findingTypes[0] ?? "unboundedFanOut"
	const fields = {
		filePath: `src/work${step}.ts`,
		symbolName: "load",
		findingType,
		subject: FINDING_TYPE_SUBJECTS[findingType],
		mechanism: "Loads unbounded orders",
		fix: "Use pagination",
		severity: "high" as const,
		impact: "high" as const,
		startLine: 1,
		endLine: 1,
		focusLine: 1,
		isOnHotPath: true,
		fixEffort: "small" as const,
		fixSketch: null,
	}
	// compute the exact fingerprint the pass hands to publication.
	const fingerprint = toInspectionFindingFingerprint({ inspectionKind: kind, ...fields })
	const issue = { ...fields, fingerprint }
	return {
		pass: { ...findingPass, step, spentDollars: step, findings: [issue, issue] },
		architecture: null,
		rechecks: null,
	}
}

/** Creates a Topic and a pinned Inspection for the given owner, or for a new disposable one. */
export async function seedInspectionRecoveryFixture(
	kind: InspectionKind,
	existingOwnerId?: string,
): Promise<StoredCheckpointOptions> {
	// Seed a distinct Topic and pinned selection in the disposable database.
	const ownerId = existingOwnerId ?? crypto.randomUUID()
	const topicId = crypto.randomUUID()
	const inspectionId = crypto.randomUUID()
	// Keep the owner that already exists.
	const username = ownerId.slice(0, 10)
	const identity = { topicId, ownerId, inspectionKind: kind, githubOwner: "sample", repositoryVisibility: "public" }
	const owner = { username, usernameNormalized: username, email: `${username}@example.invalid`, name: "Fixture" }
	await db
		.insert(users)
		.values({ id: ownerId, ...owner })
		.onConflictDoNothing()
	await db.insert(topics).values({
		id: topicId,
		ownerId,
		name: "Fixture",
		topicKind: "inspection",
		inspectionKind: kind,
		visibility: "private",
	})

	// use real foreign keys and encryption for all recovery records.
	await db.insert(inspectionRepositories).values({
		...identity,
		githubRepositoryId: 42,
		githubName: "fixture",
		defaultBranch: "main",
		inspectableBytes: 100,
	})
	await db.insert(inspections).values({
		...identity,
		id: inspectionId,
		billedUserId: ownerId,
		commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
		progressRevision: 0,
		trigger: "manual",
	})
	return {
		inspectionKind: kind,
		topicId,
		commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
		charge: { inspectionId, billedUserId: ownerId, reservedCents: 0 },
		modulePaths: null,
		progressRevision: 0,
	}
}

/**
 * Returns what the Inspection's finding requests have spent or still hold, in cents.
 */
export async function loadCommittedCents(inspectionId: string): Promise<number> {
	const [inspectionRow] = await db
		.select({ committedCents: inspections.finderCommittedCents })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	return Number(inspectionRow?.committedCents)
}

/**
 * Returns the Inspection's row.
 */
export async function loadInspectionRow(inspectionId: string): Promise<typeof inspections.$inferSelect> {
	const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
	if (!inspectionRow) {
		throw new Error("Missing Inspection")
	}
	return inspectionRow
}

/**
 * Changes fields of the Inspection's row.
 */
export async function updateInspectionRow(
	inspectionId: string,
	rowFields: Partial<typeof inspections.$inferInsert>,
): Promise<void> {
	await db.update(inspections).set(rowFields).where(eq(inspections.id, inspectionId))
}
