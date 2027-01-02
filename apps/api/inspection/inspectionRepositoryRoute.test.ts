// cover authorized edits, bounded file selections and recovery from a size pause
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { type InspectionKind, inspectionModels, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import type { topics } from "@carlnotes/db/schema/topics"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import * as readPreview from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import type { RepositoryReader, RepositoryTreeEntry } from "@carlnotes/pipeline/inspections/repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import { toSignedInApp } from "../testSession"
import * as accessibleFindings from "../topic/accessibleFindings"
import { inspectionRepositoryRoute } from "./inspectionRepositoryRoute"

// an editor of their own for each test, so no test or rerun inside a minute is over the tool callers' rate limit
let repositoryOwner: string
let savedModel: ReleasedInspectionModel
let kind: InspectionKind
let editorId: string

// the tree the reader lists, the Inspection Repository's pause and module paths, and the queries the pool was sent
let tree: RepositoryTreeEntry[]
let pauseReason: string | null
let storedModulePaths: string[] | null
let sentQueries: SentQuery[]
let isRepositoryRead: boolean
// whether the Inspection still has the owner that the form was read with
let isOwnerUnchanged: boolean

// a reader of a public repository with the test's tree, whose root names its workspace members
function toFakeReader(): RepositoryReader {
	// the reads the picker, the save, and the check ask
	const fakeReader = {
		readRepositoryById: async () => {
			isRepositoryRead = true
			return SHOP_REPOSITORY
		},
		readDefaultBranchCommit: async () => "abc1234",
		listTree: async () => tree,
		readFiles: async () => new Map([["package.json", JSON.stringify({ workspaces: ["apps/*"] })]]),
	}
	return fakeReader as unknown as RepositoryReader
}

// store the model that a save names, and return the saved row if the Inspection still has the form's owner
function applyInspectionRepositoryUpdate({ text, values }: SentQuery): unknown[][] {
	if (text.includes('"inspection_model" =')) {
		savedModel = inspectionModels.find((inspectionModel) => values.includes(inspectionModel)) ?? savedModel
	}
	return isOwnerUnchanged && text.includes("returning") ? [["topic-1"]] : []
}

// a repository of 14,800,000 inspectable bytes in two members, an Inspection Repository with no pause, and an editor
beforeEach(() => {
	editorId = `editor-${crypto.randomUUID()}`
	repositoryOwner = "owner-1"
	savedModel = "anthropicPremium"
	kind = "performance"
	// Measure the same files on each reload.
	tree = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 11_800_000)]
	pauseReason = null
	storedModulePaths = ["apps/web"]
	isRepositoryRead = false
	isOwnerUnchanged = true
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockImplementation(toFakeReader)

	// the Topic the editor may view, and edit rights for the editor alone
	const inspectionTopic = { id: "topic-1", inspectionKind: "performance" } as typeof topics.$inferSelect
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue(inspectionTopic)
	spyOn(authorization, "isAllowed").mockImplementation(async (userId) => userId === editorId)

	// the reads of the Inspection Repository, and their writes
	sentQueries = stubConnectionPool(({ text, values }) => {
		if (text.startsWith('select "owner_id", "github_grant_id"')) {
			return [["owner-1", null, "public", 42]]
		}
		// the route's read
		if (text.startsWith('select "topic_id", "github_repository_id"')) {
			return [["topic-1", 42, storedModulePaths, pauseReason, "public", savedModel, kind, repositoryOwner, 11_800_000]]
		}

		// Read and change only the model selected in an authorized transaction.
		if (text.startsWith('select "inspection_model" from "topic_repositories"') && values.includes(repositoryOwner)) {
			return [[savedModel]]
		}
		if (text.startsWith('update "topic_repositories"')) {
			return applyInspectionRepositoryUpdate({ text, values })
		}

		// the check's read
		if (text.startsWith('select "github_repository_id", coalesce(') && text.includes('"pause_reason"')) {
			return [[42, storedModulePaths, pauseReason]]
		}
		return []
	})
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a request to an Inspection Repository route as a user, and its status and body
async function requestInspectionRepository(
	userId: string,
	path: string,
	init: RequestInit = {},
): Promise<[number, Record<string, unknown>]> {
	const response = await toSignedInApp(inspectionRepositoryRoute, userId).request(
		`/topics/topic-1/repository${path}`,
		init,
	)
	return [response.status, (await response.json()) as Record<string, unknown>]
}

// a save of module paths by the editor
function saveModulePaths(modulePaths: string[]): Promise<[number, Record<string, unknown>]> {
	return requestInspectionRepository(editorId, "/module-paths", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ modulePaths }),
	})
}

// the Inspection Repository writes the requests sent
function toInspectionRepositoryWrites(): SentQuery[] {
	return sentQueries.filter(({ text }) => text.startsWith('update "topic_repositories"'))
}

test("the picker reads every module with its size and the module paths picked", async () => {
	const [status, body] = await requestInspectionRepository(editorId, "/modules")
	expect(status).toBe(200)
	expect(body).toEqual({
		inspectionModel: "anthropicPremium",
		canEditInspectionModel: false,
		canUseSharedReads: false,
		inspectableFileCount: 60,
		modules: [
			{ path: "apps/api", inspectableBytes: 3_000_000 },
			{ path: "apps/web", inspectableBytes: 11_800_000 },
		],
		modulePaths: ["apps/web"],
		inspectableBytes: 11_800_000,
		succeededInspectionCosts: [],
		defaultInspectionModel: "anthropicStandard",
	})
})

test("a saved whole repository distinguishes omitted files from an exact fit", async () => {
	storedModulePaths = null
	tree = [
		...toFolderFiles("apps/api", 3_000_000),
		...toFolderFiles("apps/web", INSPECTION_SIZE_LIMIT_BYTES - 1_000_000),
	]
	const [status, body] = await requestInspectionRepository(editorId, "/modules")
	expect(status).toBe(200)
	expect(body.inspectableBytes).toBe(INSPECTION_SIZE_LIMIT_BYTES)
	expect(body.omittedFileCount).toBeGreaterThan(0)
})

test("an editor's save stores module paths at or under the limit", async () => {
	const [status, body] = await saveModulePaths(["apps/api"])
	expect([status, body]).toEqual([200, { modulePaths: ["apps/api"], inspectableBytes: 3_000_000, pauseReason: null }])
	expect(toInspectionRepositoryWrites()[0]?.values).toContain('{"apps/api"}')
})

test("a save for an Inspection that got another owner meanwhile changes nothing", async () => {
	isOwnerUnchanged = false
	expect(await saveModulePaths(["apps/api"])).toEqual([403, { error: "forbidden" }])
	expect(toInspectionRepositoryWrites()[0]?.text).toContain('"topic_repositories"."owner_id" = $')
})

test("a save of no module path stores null for a whole repository under the limit", async () => {
	const [status, body] = await saveModulePaths([])
	expect([status, body]).toEqual([200, { modulePaths: null, inspectableBytes: 14_800_000, pauseReason: null }])
	expect(toInspectionRepositoryWrites()).toHaveLength(1)
})

test("a save over the limit stores the measured selection", async () => {
	// a whole repository that grew to 2,000,000 bytes over the limit
	tree = [
		...toFolderFiles("apps/api", 3_000_000),
		...toFolderFiles("apps/web", INSPECTION_SIZE_LIMIT_BYTES - 1_000_000),
	]
	const [status, body] = await saveModulePaths([])
	expect(status).toBe(200)
	expect(body).toMatchObject({ inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES })
	expect(body.omittedFileCount).toBeGreaterThan(0)

	// keep rejecting invalid paths
	expect((await saveModulePaths(["apps/missing"]))[1]).toEqual({ refusal: "unknownModulePath" })
	expect(toInspectionRepositoryWrites()).toHaveLength(1)
})

test("a small workspace still fits beside an unrelated dataset", async () => {
	tree = [...tree, { path: "data/dump.bin", size: 2_000_000_000 }]
	expect((await saveModulePaths(["apps/api"]))[1]).toMatchObject({ pauseReason: null })
	expect(toInspectionRepositoryWrites()).toHaveLength(1)
})

test("a save that fits clears an oversized pause, even for a tree over 1 GB", async () => {
	// the pause clears in the same write as the pick
	pauseReason = "oversized"
	expect((await saveModulePaths(["apps/api"]))[1]).toMatchObject({ pauseReason: null })
	expect(toInspectionRepositoryWrites()[0]?.text).toContain('"paused_at" = ')

	// ignore unselected assets when checking a size pause
	tree = [...tree, { path: "data/dump.bin", size: 2_000_000_000 }]
	expect((await saveModulePaths(["apps/api"]))[1]).toMatchObject({ pauseReason: null })
	expect(toInspectionRepositoryWrites()[1]?.text).toContain('"paused_at" = ')
})

test("Check again clears an archived pause once the repository is no longer archived", async () => {
	pauseReason = "archived"
	const [status, body] = await requestInspectionRepository(editorId, "/check", { method: "POST" })
	expect([status, body]).toEqual([200, { pauseReason: null }])
	expect(toInspectionRepositoryWrites()).toHaveLength(1)
})

test("a user who may view and not edit is refused before any read of GitHub", async () => {
	const subscriberId = `subscriber-${crypto.randomUUID()}`
	const saveRequest = { method: "PUT", headers: { "content-type": "application/json" }, body: '{"modulePaths":[]}' }

	// the save, the check, and the picker
	expect((await requestInspectionRepository(subscriberId, "/module-paths", saveRequest))[0]).toBe(403)
	expect((await requestInspectionRepository(subscriberId, "/check", { method: "POST" }))[0]).toBe(403)
	expect((await requestInspectionRepository(subscriberId, "/modules"))[0]).toBe(403)

	// GitHub was asked nothing and nothing was written
	expect(isRepositoryRead).toBe(false)
	expect(toInspectionRepositoryWrites()).toEqual([])
})

test("a Topic the user may not view is not found", async () => {
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue(null)
	expect((await requestInspectionRepository(editorId, "/modules"))[0]).toBe(404)
	expect(isRepositoryRead).toBe(false)
})

function chooseModel(inspectionModel: string, modulePaths?: string[]): ReturnType<typeof requestInspectionRepository> {
	return requestInspectionRepository(editorId, "/module-paths", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ inspectionModel, modulePaths }),
	})
}

test.each(inspectionModels)(
	"the owner saves and reloads %s without starting or rescheduling an Inspection",
	async (model) => {
		// Keep the current workspace and size pause on a model-only edit.
		repositoryOwner = editorId
		savedModel = model === "anthropicPremium" ? "anthropicStandard" : "anthropicPremium"
		pauseReason = "oversized"
		const [status, selection] = await chooseModel(model)
		expect(status).toBe(200)
		expect(selection).toEqual({ modulePaths: ["apps/web"], inspectableBytes: 11_800_000, pauseReason: "oversized" })
		expect(isRepositoryRead).toBe(false)

		// Check the model that a fresh picker returns, and that the save writes the model alone. The last read stays.
		const [, reload] = await requestInspectionRepository(editorId, "/modules")
		expect(reload).toMatchObject({ inspectionModel: model, canEditInspectionModel: true })
		const [update] = toInspectionRepositoryWrites()
		expect(update?.values).toContain(model)
		expect(update?.text).not.toMatch(/read_baseline|pause|schedule|commit|module_paths/)
		expect(sentQueries.some((query) => query.text.startsWith("insert "))).toBe(false)
		// Pin only legacy runs with no saved starting model.
		const pinRunningModel = sentQueries.find((query) => query.text.startsWith('update "inspections"'))
		expect(pinRunningModel?.text).toContain('"platform_model" is null')
		expect(pinRunningModel?.values).toContain("running")
	},
)

test("deny non-owner edits, unknown models, changes away from Security Opus, and connected keys", async () => {
	// Deny a Topic editor even when the edit includes a workspace.
	expect((await chooseModel("openaiPremium", ["apps/api"]))[0]).toBe(403)
	expect(isRepositoryRead).toBe(false)
	repositoryOwner = editorId
	expect((await chooseModel("unknown"))[0]).toBe(400)
	kind = "security"
	savedModel = "anthropicStandard"
	expect((await chooseModel("anthropicPremium"))[0]).toBe(403)

	// Enforce billing at the write even if the owner opened Edit before connecting a key.
	kind = "performance"
	spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue("customer")
	expect((await requestInspectionRepository(editorId, "/modules"))[1].canEditInspectionModel).toBe(false)
	expect((await chooseModel("openaiStandard"))[0]).toBe(403)
	expect(toInspectionRepositoryWrites()).toHaveLength(0)
})

test("price a draft for the owner without issuing a start confirmation or changing the Topic", async () => {
	const preview = spyOn(readPreview, "previewInspectionReadOptions").mockResolvedValue({
		quote: { estimateCents: 9559, estimateLowCents: 7250, estimateHighCents: 12114 } as readPreview.InspectionReadQuote,
	})
	const draft = { inspectionModel: "anthropicStandard", modulePaths: ["apps/web"] }
	const request = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(draft) }
	expect((await requestInspectionRepository(editorId, "/estimate", request))[0]).toBe(403)
	expect(preview).not.toHaveBeenCalled()

	// Send the same draft from the owner.
	repositoryOwner = editorId
	spyOn(aliases, "hasSharedReadDeployments").mockResolvedValue(true)
	expect((await requestInspectionRepository(editorId, "/modules"))[1].canUseSharedReads).toBe(true)
	expect(await requestInspectionRepository(editorId, "/estimate", request)).toEqual([
		200,
		{ estimateCents: 9559, estimateLowCents: 7250, estimateHighCents: 12114 },
	])
	expect(preview).toHaveBeenCalledWith("topic-1", editorId, expect.objectContaining({ draft }))
	expect(toInspectionRepositoryWrites()).toHaveLength(0)
})
