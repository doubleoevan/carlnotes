import { afterEach, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { users } from "@carlnotes/db/schema/users"
import * as caches from "@carlnotes/db/statusReadCaches"
import * as pages from "@carlnotes/db/visitorPageCaches"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { eq } from "drizzle-orm"
import type { StoredCheckpointOptions } from "./inspectionCheckpoint"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	isIsolatedInspectionDatabase,
	seedInspectionRecoveryFixture,
} from "./inspectionRecoveryFixtures"
import { pinInspectionCommit } from "./pinInspectionCommit"
import type { RepositoryReader } from "./repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "./repositoryReaderTestFixtures"

// the newest commit of a branch that moved on after the fixture's Inspection
export const NEWEST_COMMIT_SHA = "d00df00d".padEnd(40, "0")

// a test that changes rows, so it runs only on a disposable database
export const isolatedDatabaseTest = test.skipIf(!isIsolatedInspectionDatabase)

/** Restore the local credentials and test doubles separately for each test file. */
export function setUpInspectionRecoveryTests(): void {
	const restore = saveEnvSettings(["ENCRYPTION_KEYS", "LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	afterEach(() => {
		mock.restore()
		restore()
	})
}

export async function withInspectionFixture(
	kind: InspectionKind,
	run: (options: StoredCheckpointOptions) => Promise<void>,
): Promise<void> {
	// suppress external updates and clean up the isolated owner even on assertion failure.
	Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`
	spyOn(caches, "clearStatusReads").mockResolvedValue(undefined)
	spyOn(pages, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	// remove the disposable account after each scenario.
	const options = await seedInspectionRecoveryFixture(kind)
	try {
		await run(options)
	} finally {
		await db.delete(users).where(eq(users.id, options.charge.billedUserId))
	}
}

export async function startFullInspection(options: StoredCheckpointOptions): Promise<StoredCheckpointOptions> {
	// pin the same repository on an owner-requested Full read.
	const rerunInspectionId = crypto.randomUUID()
	await db.insert(inspections).values({
		id: rerunInspectionId,
		topicId: options.topicId,
		billedUserId: options.charge.billedUserId,
		inspectionKind: options.inspectionKind ?? "performance",
		githubOwner: "sample",
		repositoryVisibility: "public",
		commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
		trigger: "manual",
		progressRevision: 0,
		readMode: "full",
	})
	return { ...options, charge: { ...options.charge, inspectionId: rerunInspectionId }, heartbeat: () => {} }
}

/** Starts a manual full read whose owner confirmed the estimate of the branch's newest commit. */
export async function startOnMovedBranch(options: StoredCheckpointOptions): Promise<StoredCheckpointOptions> {
	const newInspectionOptions = await startFullInspection(options)
	await db
		.update(inspections)
		.set({ commitSha: null, confirmedCommitSha: NEWEST_COMMIT_SHA })
		.where(eq(inspections.id, newInspectionOptions.charge.inspectionId))
	return newInspectionOptions
}

/** Pins the Inspection while its branch is at the newest commit, and returns the commit that it stored. */
export async function pinOnMovedBranch(options: StoredCheckpointOptions): Promise<string | undefined> {
	const reader = {
		readRepositoryById: async () => ({ ...SHOP_REPOSITORY, githubOwner: "sample" }),
		readDefaultBranchCommit: async () => NEWEST_COMMIT_SHA,
		listTree: async () => toFolderFiles("src", 400_000),
		readFiles: async () => new Map(),
	} as unknown as RepositoryReader
	const pinResult = await pinInspectionCommit({ inspectionId: options.charge.inspectionId, reader })
	return pinResult.status === "pinned" ? pinResult.commitSha : undefined
}

export function pendingInspectionModelAttempt(
	inspectionId: string,
	payer: InspectionModelAttempt["payer"],
	step: number,
): InspectionModelAttempt {
	return {
		id: crypto.randomUUID(),
		inspectionId,
		logicalCallId: `${inspectionId}:finder:${step}`,
		role: "finder",
		step,
		subject: null,
		attempt: 1,
		payer,
		alias: "test",
		effort: "high",
		startedAt: Date.now(),
		durationMs: null,
		status: "pending",
		receipt: null,
		requestedLifetime: null,
		effectiveLifetime: null,
		tokens: null,
		rates: { inputCostPerToken: 0, cacheReadInputTokenCost: 0, cacheCreationInputTokenCost: 0, outputCostPerToken: 0 },
		costDollars: null,
		tools: [],
	}
}

export function paidInspectionModelAttempt(
	attempt: InspectionModelAttempt,
	receipt = crypto.randomUUID(),
): InspectionModelAttempt {
	return { ...attempt, receipt, status: "succeeded", durationMs: 100, costDollars: 1 }
}
