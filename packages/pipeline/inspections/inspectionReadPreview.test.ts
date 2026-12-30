// who estimates a read and how long the caller waits: a person's preview runs on the inspections worker, a client that
// polls gets "pending" while it runs, and a start reuses the stored quote of the same commit
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DEFAULT_INSPECTION_MODEL } from "@carlnotes/contracts/enums"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import * as inspectionExecution from "@carlnotes/db/inspectionExecution"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import * as skills from "@carlnotes/db/packageSkills"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as temporalClient from "../temporalClient"
import {
	type InspectionQuotes,
	type InspectionReadQuote,
	type PreviewRepository,
	previewInspectionRead,
	previewInspectionReadHere,
	previewInspectionReadOptions,
} from "./inspectionReadPreview"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as installedReader from "./installedRepositoryReader"
import type { RepositoryReader } from "./repositoryReader"
import { saveReadQuotes, toReadQuotesKey } from "./storedReadQuotes"

// the inspection Topic's repository row, at the commit of its last read
const REPOSITORY_ROW = {
	topicId: "topic-1",
	ownerId: "owner-1",
	inspectionKind: "performance",
	inspectionModel: DEFAULT_INSPECTION_MODEL,
	githubRepositoryId: 42,
	githubOwner: "acme",
	githubName: "shop",
	defaultBranch: "main",
	repositoryVisibility: "public",
	inspectedCommitSha: "commit-1",
	hasReadBaseline: true,
	inspectableBytes: 20_000,
	modulePaths: null,
}

// the commit that the default branch points to, which a test moves
let defaultBranchCommitSha = "commit-2"

// authorize the repository, and fail a test in which this process reads the repository's files
beforeEach(() => {
	defaultBranchCommitSha = "commit-2"
	stubRedisClient()
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_repositories"') ? [toSelectionRow(authorizedRepositoryColumns, REPOSITORY_ROW)] : [],
	)
	spyOn(inspectionExecution, "loadInspectionPayer").mockResolvedValue("platform")
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("model-1")
	spyOn(inspectionSnapshot, "readInspectionSnapshot").mockRejectedValue(new Error("the api read the snapshot"))
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue({
		readRepositoryById: async () => ({ githubRepositoryId: 42, visibility: "public", isArchived: false }),
		readDefaultBranchCommit: async () => defaultBranchCommitSha,
	} as unknown as RepositoryReader)
})
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// the quotes that the worker stores for the owner at a commit
const toQuotes = (commitSha: string): InspectionQuotes => {
	const quote = { topicId: "topic-1", ownerFull: false, commitSha, estimateCents: 120 } as InspectionReadQuote
	return { quote, fullInspection: { ...quote, ownerFull: true, estimateCents: 900 } }
}
const storeQuotes = async (commitSha: string): Promise<void> => {
	const previewRepository = { ...REPOSITORY_ROW, commitSha, baseline: "commit-1" } as unknown as PreviewRepository
	await saveReadQuotes(await toReadQuotesKey(previewRepository, "owner-1", false), toQuotes(commitSha))
}

test("a client that polls gets pending while the worker's preview runs, then its quotes", async () => {
	const runOnWorker = spyOn(temporalClient, "runInspectionReadPreviewWorkflow").mockRejectedValueOnce(
		new temporalClient.ReadPreviewWaitEndedError(),
	)
	const pollOptions = { ownerFull: false, includeFullInspection: true, pendingWait: "poll" } as const
	expect(await previewInspectionReadOptions("topic-1", "owner-1", pollOptions)).toBe("pending")

	// the preview is asked for on its own queue, with a few seconds to wait
	expect(runOnWorker).toHaveBeenCalledWith(
		{
			topicId: "topic-1",
			userId: "owner-1",
			ownerFull: false,
			includeFullInspection: true,
			isSmallSelection: true,
		},
		4_000,
	)

	// the next poll finds the quotes that the worker stored and starts no preview
	await storeQuotes("commit-2")
	expect(await previewInspectionReadOptions("topic-1", "owner-1", pollOptions)).toEqual(toQuotes("commit-2"))
	expect(runOnWorker).toHaveBeenCalledTimes(1)
})

test("a wait that ends on the last request, and a failed preview, return the kind's default full quote", async () => {
	const runOnWorker = spyOn(temporalClient, "runInspectionReadPreviewWorkflow")
	for (const [pendingWait, previewError] of [
		["final", new temporalClient.ReadPreviewWaitEndedError()],
		[undefined, new temporalClient.ReadPreviewWaitEndedError()],
		["poll", new Error("no Temporal server")],
	] as const) {
		runOnWorker.mockRejectedValueOnce(previewError)
		const defaultQuotes = await previewInspectionReadOptions("topic-1", "owner-1", { ownerFull: false, pendingWait })
		expect(defaultQuotes).toMatchObject({ quote: { mode: "full", commitSha: "commit-2", totalBytes: 20_000 } })
	}

	// an app that does not poll waits for as long as a request can last
	expect(runOnWorker.mock.calls.map(([, waitMs]) => waitMs)).toEqual([4_000, 90_000, 4_000])
})

test("a start reuses the quote it confirms, and a new commit is estimated again", async () => {
	const runOnWorker = spyOn(temporalClient, "runInspectionReadPreviewWorkflow").mockResolvedValue(toQuotes("commit-3"))
	await storeQuotes("commit-2")

	// the next read and the full read both come from the one stored estimate
	expect(await previewInspectionRead("topic-1", "owner-1", false)).toMatchObject({ estimateCents: 120 })
	expect(await previewInspectionRead("topic-1", "owner-1", true)).toMatchObject({ ownerFull: true, estimateCents: 900 })
	expect(runOnWorker).not.toHaveBeenCalled()

	// another person, and a commit pushed since, have no stored quote
	await previewInspectionRead("topic-1", "editor-1", false)
	defaultBranchCommitSha = "commit-3"
	expect(await previewInspectionRead("topic-1", "owner-1", false)).toMatchObject({ commitSha: "commit-3" })
	expect(runOnWorker).toHaveBeenCalledTimes(2)
})

test("pin the publication before the worker reads the files for a quote", async () => {
	const calls: string[] = []
	const version = spyOn(skills, "inspectionCatalogVersion").mockImplementation(async () => {
		calls.push("catalog")
		return "first"
	})
	// A catalog change during the archive read must invalidate the original key.
	spyOn(inspectionSnapshot, "readInspectionSnapshot").mockImplementation(async () => {
		calls.push("files")
		version.mockResolvedValue("next")
		throw Error("end of test read")
	})
	await previewInspectionReadHere({
		topicId: "topic-1",
		userId: "owner-1",
		ownerFull: false,
		includeFullInspection: true,
		isSmallSelection: true,
	})
	expect(calls).toEqual(["catalog", "files"])
})
