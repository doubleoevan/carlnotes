// the estimate of an offered Inspection's next read for its next owner. it uses the next owner's plan or provider key,
// the next owner's GitHub access, and the file notes that the next owner would get a copy of
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as estimates from "@carlnotes/contracts/inspectionEstimates"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as savedNotes from "@carlnotes/db/inspectionFileNotes"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { runWithRequestMemo } from "@carlnotes/db/requestMemo"
import * as monitoring from "@carlnotes/server/monitoring"
import * as temporalClient from "../temporalClient"
import { FULL_READ_LIFETIME_MS } from "./inspectionReadDecision"
import type { InspectionReadEvidence } from "./inspectionReadHistory"
import {
	LAST_READ_FILES,
	NEXT_COMMIT_FILES,
	stubPreviewedRepository,
	toLastRead,
} from "./inspectionReadPlanTestFixtures"
import { type InspectionQuotes, previewInspectionReadHere, previewInspectionReadOptions } from "./inspectionReadPreview"
import type { StoredInspectionMap } from "./inspectionRepositoryMap"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as installedRepositoryReader from "./installedRepositoryReader"

// the next owner of an offered Inspection, with a GitHub grant
const NEXT_OWNER = { userId: "next-1", githubGrantId: "grant-9" }

beforeEach(() => {
	stubRedisClient()
})
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// return the present owner's last read, with a file note on each file
function toLastReadWithFileNotes(lastReadFields: Partial<InspectionReadEvidence> = {}): InspectionReadEvidence {
	return { ...toLastRead(), fileNoteVersion: 1, leadDecisions: {}, ...lastReadFields }
}

// estimate the next read on the worker, for the present owner or for a next owner
function previewReadFor(userId: string, nextOwner?: typeof NEXT_OWNER): Promise<InspectionQuotes | null> {
	const previewInput = { topicId: "topic-1", userId, ownerFull: false, includeFullInspection: false }
	return previewInspectionReadHere({ ...previewInput, nextOwner })
}

// stub a next owner who pays with their own provider key, on another model than the last read
function stubNextOwnerKey(): void {
	spyOn(inspectionBillingPin, "loadInspectionPayer").mockImplementation(async (userId) =>
		userId === NEXT_OWNER.userId ? "customer" : "platform",
	)
	spyOn(inspectionBillingPin, "customerInspectionGrant").mockImplementation(async (userId) => {
		if (userId !== NEXT_OWNER.userId) {
			throw new Error("the read asked for the key of another person")
		}
		return {
			credential: { provider: "anthropic", apiKey: "test-key" },
			modelId: "claude-fable-5-2",
			efforts: ["high"],
		} as unknown as Awaited<ReturnType<typeof inspectionBillingPin.customerInspectionGrant>>
	})
}

test("a next owner without a key gets the present owner's estimate, from the same file notes and their own access", async () => {
	stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES)
	const previewFileNotesSpy = spyOn(savedNotes, "previewFileNotes").mockResolvedValue(new Map())
	const ownerQuotes = await previewReadFor("owner-1")
	const nextOwnerQuotes = await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)

	// expect one small read that the platform pays for
	expect(nextOwnerQuotes?.quote).toMatchObject({ mode: "incremental", reasons: [], payer: "platform" })
	expect(nextOwnerQuotes).toEqual(ownerQuotes)
	expect(previewFileNotesSpy.mock.calls.map(([ownerId]) => ownerId)).toEqual(["owner-1", "owner-1"])

	// expect the next owner's preview to use the next owner's access alone
	expect(installedRepositoryReader.createNextOwnerReader).toHaveBeenCalledTimes(1)
	expect(installedRepositoryReader.createNextOwnerReader).toHaveBeenCalledWith(
		expect.objectContaining({ githubRepositoryId: 42, repositoryVisibility: "public" }),
		NEXT_OWNER,
	)
	expect(installedRepositoryReader.inspectionRepositoryReader).toHaveBeenCalledTimes(1)
})

test("the estimate for a next owner with their own key uses the key's model, and never the present owner's key", async () => {
	stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES)
	stubNextOwnerKey()
	const nextOwnerQuotes = await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)
	expect(nextOwnerQuotes?.quote).toMatchObject({
		mode: "incremental",
		reasons: [],
		payer: "customer",
		alias: expect.stringMatching(/^customer-/),
	})
	expect(nextOwnerQuotes?.quote.customerHoldCents).toBeGreaterThan(0)
	expect(nextOwnerQuotes?.quote.estimateCents).toBeGreaterThan(0)
})

test.each<[string, Partial<InspectionReadEvidence>, Map<string, string>]>([
	["rules", { rules: "the rules before" }, NEXT_COMMIT_FILES],
	["age", { lastFullAt: new Date(Date.now() - FULL_READ_LIFETIME_MS).toISOString() }, NEXT_COMMIT_FILES],
	["change", {}, new Map(LAST_READ_FILES).set("src/catalog.ts", `export const catalog = "${"y".repeat(20_000)}"\n`)],
	["baseline", { map: { ...toLastRead().map, version: 1 } as unknown as StoredInspectionMap }, NEXT_COMMIT_FILES],
])(
	"the next owner sees the full estimate and the reason %s before they accept",
	async (fullReadReason, lastReadFields, snapshotFiles) => {
		stubPreviewedRepository(toLastReadWithFileNotes(lastReadFields), snapshotFiles)
		const nextOwnerQuotes = await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)
		expect(nextOwnerQuotes?.quote).toMatchObject({ mode: "full", reasons: [fullReadReason] })
		expect(nextOwnerQuotes?.quote.estimateCents).toBeGreaterThan(0)
	},
)

test("a full read after changed rules reads only the files without a valid note", async () => {
	stubPreviewedRepository(toLastReadWithFileNotes({ rules: "the rules before" }), NEXT_COMMIT_FILES)
	const fileReadEstimateSpy = spyOn(estimates, "fileReadEstimate")
	await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)
	expect(fileReadEstimateSpy.mock.lastCall?.[0]).toMatchObject({ missingFiles: NEXT_COMMIT_FILES.size })

	// stub a valid file note of the present owner on every file
	spyOn(savedNotes, "previewFileNotes").mockImplementation(
		async (_ownerId, _githubRepositoryId, inputDigests) =>
			new Map(inputDigests.map((inputDigest) => [inputDigest, { facts: [], leads: [] }])),
	)
	restoreRedisClient()
	stubRedisClient()
	const nextOwnerQuotes = await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)
	expect(nextOwnerQuotes?.quote).toMatchObject({ mode: "full", reasons: ["rules"] })
	expect(fileReadEstimateSpy.mock.lastCall?.[0]).toMatchObject({ missingFiles: 0, missingBytes: 0 })
})

test("a failed estimate gives a next owner no quote, and the present owner the default estimate", async () => {
	stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES)
	spyOn(inspectionSnapshot, "readInspectionSnapshot").mockRejectedValue(new Error("GitHub is down"))
	const reportErrorNameSpy = spyOn(monitoring, "reportErrorName").mockImplementation(() => {})
	expect(await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)).toBeNull()
	expect(reportErrorNameSpy.mock.calls.map(([, , errorContext]) => errorContext)).toEqual([
		{ step: "nextOwnerEstimate" },
	])
	expect((await previewReadFor("owner-1"))?.quote).toMatchObject({ mode: "full", reasons: ["coverage"] })

	// expect the same if the worker can't be reached
	spyOn(temporalClient, "runInspectionReadPreviewWorkflow").mockRejectedValue(new Error("no Temporal server"))
	const previewOptions = { ownerFull: false, pendingWait: "poll" } as const
	expect(
		await previewInspectionReadOptions("topic-1", NEXT_OWNER.userId, { ...previewOptions, nextOwner: NEXT_OWNER }),
	).toBeNull()
	expect(await previewInspectionReadOptions("topic-1", "owner-1", previewOptions)).toMatchObject({
		quote: { mode: "full" },
	})
})

test("the api finds a next owner's stored estimate only for the same person and GitHub access", async () => {
	stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES)
	const previewWorkflowSpy = spyOn(temporalClient, "runInspectionReadPreviewWorkflow").mockImplementation(
		(previewInput) => previewInspectionReadHere(previewInput),
	)

	// preview the read as the page does
	const previewReadOnPage = (nextOwner?: {
		userId: string
		githubGrantId: string | null
	}): Promise<"pending" | InspectionQuotes | null> =>
		previewInspectionReadOptions("topic-1", NEXT_OWNER.userId, { ownerFull: false, pendingWait: "poll", nextOwner })

	// expect one estimate on the worker, and the stored estimate for the next request
	const firstQuotes = await previewReadOnPage(NEXT_OWNER)
	expect(firstQuotes).toMatchObject({ quote: { mode: "incremental" } })
	expect(await previewReadOnPage(NEXT_OWNER)).toEqual(firstQuotes)
	expect(previewWorkflowSpy).toHaveBeenCalledTimes(1)

	// expect a new estimate without the GitHub grant, and for the same person as an ordinary reader of the Topic
	await previewReadOnPage({ ...NEXT_OWNER, githubGrantId: null })
	await previewReadOnPage()
	expect(new Set(previewWorkflowSpy.mock.calls.map(([previewInput]) => previewInput.previewKey)).size).toBe(3)
})

test("one request reads a repository from GitHub once for all its Inspections, and once for each other access", async () => {
	stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES)
	spyOn(temporalClient, "runInspectionReadPreviewWorkflow").mockResolvedValue(null)
	const repositoryReader = await installedRepositoryReader.inspectionRepositoryReader("topic-1")
	const readRepositoryByIdSpy = spyOn(repositoryReader, "readRepositoryById")
	const readDefaultBranchCommitSpy = spyOn(repositoryReader, "readDefaultBranchCommit")

	// preview two Inspections for the next owner, and one Inspection for the same person without a GitHub grant
	const previewReadOnPage = (
		topicId: string,
		nextOwner: { userId: string; githubGrantId: string | null },
	): Promise<"pending" | InspectionQuotes | null> =>
		previewInspectionReadOptions(topicId, NEXT_OWNER.userId, { ownerFull: false, pendingWait: "poll", nextOwner })
	await runWithRequestMemo(() =>
		Promise.all([
			previewReadOnPage("topic-1", NEXT_OWNER),
			previewReadOnPage("topic-2", NEXT_OWNER),
			previewReadOnPage("topic-1", { ...NEXT_OWNER, githubGrantId: null }),
		]),
	)
	expect([readRepositoryByIdSpy.mock.calls.length, readDefaultBranchCommitSpy.mock.calls.length]).toEqual([2, 2])
})

test("a stop from the present owner's lost access ends for a next owner, and every other stop stays", async () => {
	// expect a quote for the next owner if only the present owner's access caused the stop
	const pausedAt = new Date("2026-12-01T12:00:00Z")
	for (const accessAndPauseFields of [
		{ accessChange: "private" },
		{ accessChange: "lost" },
		{ pausedAt, pauseReason: "unavailable" },
	] as const) {
		stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES, accessAndPauseFields)
		expect(await previewReadFor("owner-1")).toBeNull()
		expect(await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)).toMatchObject({ quote: { mode: "incremental" } })
	}

	// expect no quote for the next owner if the repository itself caused the stop
	for (const pauseReason of ["archived", "oversized"] as const) {
		stubPreviewedRepository(toLastReadWithFileNotes(), NEXT_COMMIT_FILES, { pausedAt, pauseReason })
		expect(await previewReadFor(NEXT_OWNER.userId, NEXT_OWNER)).toBeNull()
	}
})

test("a next owner without access can't read a repository that isn't public", async () => {
	stubConnectionPool(() => [])
	const privateRepository = { githubRepositoryId: 42, repositoryVisibility: "private" }
	const { createNextOwnerReader } = installedRepositoryReader
	await expect(createNextOwnerReader(privateRepository, { ...NEXT_OWNER, githubGrantId: null })).rejects.toThrow(
		"Repository is unavailable",
	)
	await expect(createNextOwnerReader(privateRepository, NEXT_OWNER)).rejects.toThrow("Repository access unavailable")
})
