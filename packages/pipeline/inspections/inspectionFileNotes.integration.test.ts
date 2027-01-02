import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import {
	claimFileNotes,
	type FileNoteScope,
	previewFileNotes,
	publishFileNotes,
	releaseFileClaims,
	retireFileNotes,
} from "@carlnotes/db/inspectionFileNotes"
import { saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import type { StoredCheckpointOptions } from "./inspectionCheckpoint"
import { isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()
async function claimFileNote(scope: FileNoteScope, key: string, deadline: Date) {
	// Claim one shared input per contender.
	const results = await claimFileNotes(scope, [key], deadline)
	const result = results.get(key)
	if (!result) {
		throw Error("Missing claim result")
	}
	return result
}
// Share a file digest across the two running kinds.
const digest = Bun.SHA256.hash("masked example", "hex")
const deadline = () => new Date(Date.now() + 60000)

function firstKind({
	charge: { billedUserId: ownerId, inspectionId },
	topicId,
}: StoredCheckpointOptions): FileNoteScope {
	return { ownerId, topicId, inspectionId, githubRepositoryId: 42, snapshot: digest, expiresAt: deadline() }
}

async function secondKind(ownerId: string): Promise<FileNoteScope> {
	// Reuse the numeric repository after a GitHub rename and transfer.
	const topicId = crypto.randomUUID()
	const inspectionId = crypto.randomUUID()
	const identity = {
		ownerId,
		topicId,
		inspectionKind: "quality" as const,
		githubOwner: "transferred",
		repositoryVisibility: "public",
	}
	await db.insert(topics).values({
		id: topicId,
		ownerId,
		name: "Quality",
		topicKind: "inspection",
		inspectionKind: "quality",
		visibility: "private",
	})
	await db.insert(inspectionRepositories).values({
		...identity,
		githubRepositoryId: 42,
		githubName: "renamed",
		defaultBranch: "main",
		inspectableBytes: 100,
	})
	await db.insert(inspections).values({ ...identity, id: inspectionId, billedUserId: ownerId, trigger: "manual" })
	return { ownerId, topicId, inspectionId, githubRepositoryId: 42, snapshot: digest, expiresAt: deadline() }
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"a dead writer's unpaid read blocks its own retry but a different Inspection takes over and fences the late reply",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Lose the original writer just after dispatch.
			const scope = firstKind(options)
			const other = await secondKind(scope.ownerId)
			const first = await claimFileNote(scope, digest, new Date(Date.now() - 1))
			if (first.status !== "claim") {
				throw Error("Missing claim")
			}
			const attempt = { ...pendingInspectionModelAttempt(scope.inspectionId, "platform", 1), role: "fileRead" as const }
			await saveInspectionAttempt(attempt)
			// Deny an unpaid retry and bind the replacement to a different payer.
			await expect(claimFileNote(scope, digest, deadline())).rejects.toThrow("unconfirmed")
			const next = await claimFileNote(other, digest, deadline())
			if (next.status !== "claim") {
				throw Error("Missing takeover")
			}
			expect(next.claim.generation).toBeGreaterThan(first.claim.generation)
			await db.transaction((tx) => publishFileNotes(tx, [{ scope: other, claim: next.claim, note: "current" }]))
			// Settle the lost invoice once and discard the late output.
			const invoice = paidInspectionModelAttempt(attempt)
			await saveInspectionAttempt(invoice)
			await saveInspectionAttempt(invoice)
			await db.transaction((tx) => publishFileNotes(tx, [{ scope, claim: first.claim, note: "late" }]))
			expect(await claimFileNote(scope, digest, deadline())).toEqual({ status: "hit", note: "current" })
			const [writer] = await db.select().from(inspections).where(eq(inspections.id, scope.inspectionId))
			expect(Number(writer?.cost)).toBe(1)
			// Refuse a read by a different owner and retain the other live link.
			const stranger = crypto.randomUUID()
			expect((await previewFileNotes(stranger, 42, [digest])).size).toBe(0)
			await expect(claimFileNote({ ...scope, ownerId: stranger }, digest, deadline())).rejects.toThrow("unavailable")
			await retireFileNotes(db, { topicId: scope.topicId })
			expect((await previewFileNotes(scope.ownerId, 42, [digest])).get(digest)).toBe("current")
			await retireFileNotes(db, { topicId: other.topicId })
			expect((await previewFileNotes(scope.ownerId, 42, [digest])).size).toBe(0)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"two kinds race for one live note and the waiter reuses the only write",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Dispatch only the one winning writer.
			const scope = firstKind(options)
			const other = await secondKind(scope.ownerId)
			const pair = await Promise.all(
				[scope, other].map(async (source) => ({ source, result: await claimFileNote(source, digest, deadline()) })),
			)
			const writer = pair.find((entry) => entry.result.status === "claim")
			const waiter = pair.find((entry) => entry.result.status === "wait")
			if (writer?.result.status !== "claim" || !waiter) {
				throw Error("Two writers")
			}
			// Require all later hits to come from that generation.
			const claim = writer.result.claim
			await db.transaction((tx) => publishFileNotes(tx, [{ scope: writer.source, claim, note: "one" }]))
			expect(await claimFileNote(waiter.source, digest, deadline())).toEqual({ status: "hit", note: "one" })
			const [free] = await db.select().from(inspections).where(eq(inspections.id, waiter.source.inspectionId))
			expect(Number(free?.cost)).toBe(0)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a released claim goes to the next Inspection, and its old writer can neither end nor overwrite the new one",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Claim two files, of which the first Inspection gives up one.
			const scope = firstKind(options)
			const other = await secondKind(scope.ownerId)
			const openDigest = Bun.SHA256.hash("another example", "hex")
			const firstClaimResult = await claimFileNote(scope, digest, deadline())
			await claimFileNote(scope, openDigest, deadline())
			expect(await claimFileNote(other, digest, deadline())).toEqual({ status: "wait" })
			// Expect the waiting Inspection to take over that file alone, with a new generation.
			await releaseFileClaims(scope, [digest])
			const nextClaimResult = await claimFileNote(other, digest, deadline())
			if (firstClaimResult.status !== "claim" || nextClaimResult.status !== "claim") {
				throw Error("Missing takeover")
			}
			const { claim: nextClaim } = nextClaimResult
			expect(nextClaim.generation).toBeGreaterThan(firstClaimResult.claim.generation)
			expect(await claimFileNote(other, openDigest, deadline())).toEqual({ status: "wait" })
			// Release the file again, as every restart of the first Inspection does, and answer it late.
			await releaseFileClaims(scope, [digest])
			expect(await claimFileNote(scope, digest, deadline())).toEqual({ status: "wait" })
			await db.transaction((tx) => publishFileNotes(tx, [{ scope, claim: firstClaimResult.claim, note: "late" }]))
			expect(await claimFileNote(scope, digest, deadline())).toEqual({ status: "wait" })
			// Keep the finished note through a release by its own writer.
			await db.transaction((tx) => publishFileNotes(tx, [{ scope: other, claim: nextClaim, note: "current" }]))
			await releaseFileClaims(other, [digest])
			expect(await claimFileNote(scope, digest, deadline())).toEqual({ status: "hit", note: "current" })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"one Inspection saves its notes while another one asks for the same files, and neither blocks the other",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Claim enough files that the second Inspection asks for them in the middle of the save.
			const scope = firstKind(options)
			const other = await secondKind(scope.ownerId)
			const digests = Array.from({ length: 64 }, (_, i) => Bun.SHA256.hash(`file ${i}`, "hex")).sort()
			const claimResults = [...(await claimFileNotes(scope, digests, deadline())).values()]
			// Save them in the opposite order, as answers can arrive.
			const writes = claimResults
				.flatMap((result) => (result.status === "claim" ? [{ scope, claim: result.claim, note: "one" }] : []))
				.reverse()
			await Promise.all([
				db.transaction((tx) => publishFileNotes(tx, writes)),
				claimFileNotes(other, digests, deadline()),
			])
			// Expect a note for every file.
			const savedNotes = [...(await claimFileNotes(other, digests, deadline())).values()]
			expect(savedNotes).toEqual(digests.map(() => ({ status: "hit", note: "one" })))
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"an Inspection releases two files while another one asks for both, and neither blocks the other",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Save the claims in the opposite order of their digests.
			const scope = firstKind(options)
			const digests = ["one", "two"].map((source) => Bun.SHA256.hash(source, "hex")).sort()
			const reversedDigests = digests.toReversed()
			for (const reversedDigest of reversedDigests) {
				await claimFileNote(scope, reversedDigest, deadline())
			}
			// Lock the first file, as a claim does, and start to release both.
			const { releaseEnd } = await db.transaction(async (tx) => {
				const lockFile = (inputDigest = "") =>
					tx.select().from(inspectionFileNotes).where(eq(inspectionFileNotes.inputDigest, inputDigest)).for("update")
				await lockFile(digests[0])
				const releaseEnd = releaseFileClaims(scope, reversedDigests)
				// Give the release time to reach its locks, then lock the second file.
				await Bun.sleep(300)
				await lockFile(digests[1])
				return { releaseEnd }
			})
			await releaseEnd
			// Expect both files to be free for the other Inspection.
			const claimResults = [...(await claimFileNotes(await secondKind(scope.ownerId), digests, deadline())).values()]
			expect(claimResults.map(({ status }) => status)).toEqual(["claim", "claim"])
		})
	},
)
