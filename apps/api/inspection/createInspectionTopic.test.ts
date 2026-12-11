// A signed-in reader can estimate on any plan. An ineligible create makes no repository request. The
// create writes the Topic, its Inspection Repository, and its first Inspection, then starts it
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as rollout from "@carlnotes/contracts/enums"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionExecution from "@carlnotes/db/inspectionExecution"
import * as dispatchInspection from "@carlnotes/pipeline/inspections/dispatchInspection"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import type { RepositoryMetadata, RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import * as startInspectionModule from "@carlnotes/pipeline/inspections/startInspection"
import * as topicImageRenders from "@carlnotes/pipeline/topicImages/topicImageRenders"
import * as moderation from "../moderation"
import * as termsAcceptance from "../termsAcceptance"
import { toSignedInApp } from "../testSession"
import { inspectionsRoute } from "./inspectionsRoute"

// a user of its own for each test, so no test or rerun inside a minute is over the tool callers' rate limit
let userId: string
const REPOSITORY_URL = "https://github.com/acme/shop"

// a repository of 14,800,000 inspectable bytes in two workspace members
const SHOP_TREE = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 11_800_000)]

// what the reader returns and each read it was asked, and the queries the stubbed pool was sent
let repository: RepositoryMetadata | RepositoryReadError
let tree: { path: string; size: number }[]
let readerCalls: string[]
let sentQueries: SentQuery[]
let duplicateRows: unknown[][]
let failingInsertTable: string | null
let ownerPlan: string | null

// the spies each test may change
let gateSpy: ReturnType<typeof spyOn<typeof authorization, "isAllowed">>
let topicsRemainingSpy: ReturnType<typeof spyOn<typeof authorization, "topicsRemaining">>
let repositoryLimitSpy: ReturnType<typeof spyOn<typeof authorization, "isOverRepositoryLimit">>
let startCheckSpy: ReturnType<typeof spyOn<typeof startInspectionModule, "checkInspectionStart">>
let reserveSpy: ReturnType<typeof spyOn<typeof dispatchInspection, "reserveAndStartInspection">>

// a reader that serves the test's repository and tree, and records each read
function toFakeReader(): RepositoryReader {
	// the reads the create asks
	const fakeReader = {
		readRepository: async () => {
			readerCalls.push("readRepository")
			if (repository instanceof RepositoryReadError) {
				throw repository
			}
			return repository
		},
		readDefaultBranchCommit: async () => {
			readerCalls.push("readDefaultBranchCommit")
			return "abc1234"
		},
		listTree: async () => {
			readerCalls.push("listTree")
			return tree
		},
		readFiles: async () => {
			readerCalls.push("readFiles")
			return new Map([["package.json", JSON.stringify({ workspaces: ["apps/*"] })]])
		},
	}
	return fakeReader as unknown as RepositoryReader
}

test("a failed default branch read returns unavailable without writing a Topic", async () => {
	const reader = toFakeReader()
	spyOn(reader, "readDefaultBranchCommit").mockRejectedValue(new RepositoryReadError("failed", "GitHub unavailable"))
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockReturnValue(reader)

	// Preview and creation share the same temporary failure response.
	expect((await postInspectionTopic("/inspection-topics/preview", {}))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", {}))[0]).toBe(503)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

// a user on the plan with Topics and repositories left, a public repository, and a start that passes
beforeEach(() => {
	userId = `inspector-${crypto.randomUUID()}`
	repository = SHOP_REPOSITORY
	tree = SHOP_TREE
	readerCalls = []
	duplicateRows = []
	failingInsertTable = null
	ownerPlan = null

	// the reader serves the test's repository and tree, and records each read
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockImplementation(toFakeReader)

	// the pool: the duplicate check, the inspections row's id, and an insert that fails for a test that asks
	sentQueries = stubConnectionPool(({ text }) => {
		if (failingInsertTable && text.startsWith(`insert into "${failingInsertTable}"`)) {
			throw Object.assign(new Error("duplicate key value"), { code: "23505" })
		}

		// the duplicate check's rows, the owner's access row for a test that names a plan, and the inspections row's id
		if (text.startsWith('select "topic_id" from "topic_repositories"')) {
			return duplicateRows
		}
		if (ownerPlan && text.includes('from "users"')) {
			return [["user", ownerPlan, null, null, null]]
		}
		return text.startsWith('insert into "inspections"') ? [["inspection-1"]] : []
	})

	// the gate, the limits, and the start's refusals pass, and the start starts
	spyOn(termsAcceptance, "hasAcceptedCurrentTerms").mockResolvedValue(true)
	spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)
	gateSpy = spyOn(authorization, "isAllowed").mockResolvedValue(true)
	topicsRemainingSpy = spyOn(authorization, "topicsRemaining").mockResolvedValue(3)
	repositoryLimitSpy = spyOn(authorization, "isOverRepositoryLimit").mockResolvedValue(false)
	startCheckSpy = spyOn(startInspectionModule, "checkInspectionStart").mockResolvedValue(null)
	reserveSpy = spyOn(dispatchInspection, "reserveAndStartInspection").mockResolvedValue({
		status: "started",
		inspectionId: "inspection-1",
	})
	spyOn(topicImageRenders, "startTopicImageRender").mockResolvedValue(undefined as never)
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a preview or a create by the user, and its status and body
async function postInspectionTopic(
	path: "/inspection-topics" | "/inspection-topics/preview",
	payload: Record<string, unknown>,
): Promise<[number, unknown]> {
	const response = await toSignedInApp(inspectionsRoute, userId).request(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ repositoryUrl: REPOSITORY_URL, inspectionKind: "performance", ...payload }),
	})
	return [response.status, await response.json()]
}

// whether a query wrote a Topic, an Inspection Repository, or an Inspection
function hasWrittenInspectionTopic(): boolean {
	const writtenTables = ['insert into "topics"', 'insert into "topic_repositories"', 'insert into "inspections"']
	return sentQueries.some((sentQuery) => writtenTables.some((writtenTable) => sentQuery.text.startsWith(writtenTable)))
}

test("a legacy request for a free inspection cannot start paid work", async () => {
	const [status] = await postInspectionTopic("/inspection-topics", { usesFreePublicInspectionAllowance: true })
	expect(status).toBe(409)
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect((await postInspectionTopic("/inspection-topics", { usesFreePublicInspectionAllowance: false }))[0]).toBe(200)
})

test("visitors, ineligible starts and invalid URLs make no GitHub request", async () => {
	// a visitor is unauthorized
	const visitorResponse = await inspectionsRoute.request("/inspection-topics/preview", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ repositoryUrl: REPOSITORY_URL, inspectionKind: "performance" }),
	})
	expect(visitorResponse.status).toBe(401)

	// a user who fails inspection:create, and a url on another host
	gateSpy.mockResolvedValue(false)
	expect(await postInspectionTopic("/inspection-topics", {})).toEqual([403, { refusal: "planWithoutInspections" }])
	expect(gateSpy).toHaveBeenCalledWith(userId, "inspection:create")
	gateSpy.mockResolvedValue(true)
	expect(await postInspectionTopic("/inspection-topics", { repositoryUrl: "https://gitlab.com/acme/shop" })).toEqual([
		422,
		{ refusal: "notGitHubRepositoryUrl" },
	])

	// an unknown inspection kind fails the payload
	expect((await postInspectionTopic("/inspection-topics", { inspectionKind: "accessibility" }))[0]).toBe(400)
	expect(readerCalls).toEqual([])
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a preview returns the repository, its modules, and the estimate of what is picked, and writes nothing", async () => {
	// the whole repository: 14,800,000 bytes, about $186.60, with the repository's name as the title
	const shopModules = [
		{ path: "apps/api", inspectableBytes: 3_000_000 },
		{ path: "apps/web", inspectableBytes: 11_800_000 },
	]
	expect(await postInspectionTopic("/inspection-topics/preview", {})).toEqual([
		200,
		{
			githubOwner: "acme",
			githubName: "shop",
			topicName: "Shop Performance inspection",
			commitSha: "abc1234",
			frequency: "monthly",
			modules: shopModules,
			inspectableBytes: 14_800_000,
			estimateCents: 18660,
		},
	])

	// a name with dashes and underscores reads as capitalized words
	repository = { ...SHOP_REPOSITORY, githubName: "bean-market_v2" }
	const [, beanMarketPreview] = await postInspectionTopic("/inspection-topics/preview", {})
	expect(beanMarketPreview).toMatchObject({ topicName: "Bean Market V2 Performance inspection" })
	repository = SHOP_REPOSITORY

	// apps/api alone: 3,000,000 bytes, about $45.00
	const [, apiPreview] = await postInspectionTopic("/inspection-topics/preview", { modulePaths: ["apps/api"] })
	expect(apiPreview).toMatchObject({ inspectableBytes: 3_000_000, estimateCents: 4500 })

	// the start gate saw that estimate as a creation's, and nothing was written, reserved, or started
	expect(startCheckSpy).toHaveBeenLastCalledWith({
		ownerId: userId,
		inspectionPayer: "platform",
		trigger: "creation",
		inspectionKind: "performance",
		estimateCents: 4500,
		isRepositoryPaused: false,
	})
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect(reserveSpy).not.toHaveBeenCalled()
})

test("the server prices the selected AI model and rejects a mismatched amount or unknown model", async () => {
	// a three megabyte selection costs $45 on Fable and $18 on Sol
	const request = { modulePaths: ["apps/api"], inspectionModel: "openaiStandard" }
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(preview).toMatchObject({ estimateCents: 1800 })
	expect((await postInspectionTopic("/inspection-topics", { ...request, expectedEstimateCents: 4500 }))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", { inspectionModel: "unknown" }))[0]).toBe(400)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// the repository keeps the model and the reservation uses the confirmed estimate
	expect((await postInspectionTopic("/inspection-topics", { ...request, expectedEstimateCents: 1800 }))[0]).toBe(200)
	const repository = sentQueries.find(({ text }) => text.startsWith('insert into "topic_repositories"'))
	expect(repository?.values).toContain("openaiStandard")
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ estimateCents: 1800 }))
})

test("a connected owner keeps their own model even when the first preview is over budget", async () => {
	// The model sent by a platform client cannot override the connected provider.
	spyOn(inspectionExecution, "loadInspectionPayer").mockResolvedValue("customer")
	const request = { modulePaths: ["apps/api"], inspectionModel: "openaiStandard" }
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(preview).toMatchObject({ isUsingCustomerModel: true, estimateCents: 4500 })

	// A first refusal has no successful preview to tell the picker which provider applies.
	startCheckSpy.mockResolvedValue({ status: "refused", refusal: "short", shortCents: 50 })
	expect(await postInspectionTopic("/inspection-topics/preview", request)).toEqual([
		402,
		{ refusal: "short", shortCents: 50, isUsingCustomerModel: true },
	])
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a different payer requires a new preview even when the estimate stays the same", async () => {
	// A switch in another tab can change the payer before the server checks the quote.
	const request = { expectedEstimateCents: 18660, expectedInspectionPayer: "customer" }
	expect((await postInspectionTopic("/inspection-topics", request))[0]).toBe(503)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// A switch during creation must also stop before the first write.
	spyOn(inspectionExecution, "loadInspectionBillingPin").mockResolvedValue({ inspectionPayer: "customer" })
	expect(
		(await postInspectionTopic("/inspection-topics", { ...request, expectedInspectionPayer: "platform" }))[0],
	).toBe(503)
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect(reserveSpy).not.toHaveBeenCalled()
})

test("a changed commit or estimate requires a fresh preview before writes or reservations", async () => {
	// Reject either change independently, including a cheaper estimate on the same commit.
	for (const payload of [{ expectedCommitSha: "abc9876" }, { expectedEstimateCents: 18661 }]) {
		expect((await postInspectionTopic("/inspection-topics", payload))[0]).toBe(503)
		expect(hasWrittenInspectionTopic()).toBe(false)
		expect(reserveSpy).not.toHaveBeenCalled()
	}
})

test("an eligible owner sees repository and budget refusals in the preview before any write", async () => {
	// each refusal's setup and its status and body
	const refusalCases: { setUp: () => void; payload?: Record<string, unknown>; status: number; body: unknown }[] = [
		{ setUp: () => topicsRemainingSpy.mockResolvedValue(0), status: 403, body: { refusal: "overTopicLimit" } },
		{
			setUp: () => {
				repository = new RepositoryReadError("notFound", "not found")
			},
			status: 422,
			body: { refusal: "notFound" },
		},
		{
			setUp: () => {
				repository = { ...SHOP_REPOSITORY, visibility: "private" }
			},
			status: 422,
			body: { refusal: "notPublic" },
		},
		{
			setUp: () => {
				repository = { ...SHOP_REPOSITORY, isArchived: true }
			},
			status: 422,
			body: { refusal: "archived" },
		},
		{ setUp: () => repositoryLimitSpy.mockResolvedValue(true), status: 403, body: { refusal: "overRepositoryLimit" } },
		{
			setUp: () => {
				duplicateRows = [["topic-0"]]
			},
			status: 409,
			body: { refusal: "duplicate" },
		},
		{
			setUp: () => {
				tree = [...SHOP_TREE, { path: "data/archive.bin", size: 1_100_000_000 }]
			},
			status: 422,
			body: { refusal: "overTreeLimit" },
		},
		{ setUp: () => {}, payload: { modulePaths: ["apps/admin"] }, status: 422, body: { refusal: "unknownModulePath" } },
		{
			setUp: () => {
				tree = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 51_000_000)]
			},
			payload: { modulePaths: ["apps/web"] },
			status: 422,
			body: { refusal: "overSizeLimit" },
		},
	]

	// the first Inspection's start refusals
	refusalCases.push(
		...(
			[
				[{ status: "refused", refusal: "budgetSpent" }, 402, { refusal: "budgetSpent" }],
				[{ status: "refused", refusal: "short", shortCents: 50 }, 402, { refusal: "short", shortCents: 50 }],
				[{ status: "refused", refusal: "switchedOff" }, 503, { refusal: "paused" }],
			] as const
		).map(([startRefusal, status, body]) => ({
			setUp: () => startCheckSpy.mockResolvedValue(startRefusal),
			status,
			body,
		})),
	)

	// the preview and the create each refuse it, and neither writes
	for (const refusalCase of refusalCases) {
		refusalCase.setUp()
		const payload = refusalCase.payload ?? {}
		expect(await postInspectionTopic("/inspection-topics/preview", payload)).toEqual([
			refusalCase.status,
			refusalCase.body,
		])
		expect(await postInspectionTopic("/inspection-topics", payload)).toEqual([refusalCase.status, refusalCase.body])
		expect(hasWrittenInspectionTopic()).toBe(false)

		// back to a request that passes
		repository = SHOP_REPOSITORY
		tree = SHOP_TREE
		duplicateRows = []
		topicsRemainingSpy.mockResolvedValue(3)
		repositoryLimitSpy.mockResolvedValue(false)
		startCheckSpy.mockResolvedValue(null)
	}

	// no refusal reserved or started anything
	expect(reserveSpy).not.toHaveBeenCalled()
})

test("a whole repository at the 50 MB limit can be previewed without picking modules", async () => {
	// Quality includes tests that can take a monorepo beyond the previous limit.
	tree = [...toFolderFiles("apps/api", 30_000_000), ...toFolderFiles("apps/web", 20_000_000)]
	const [previewStatus, preview] = await postInspectionTopic("/inspection-topics/preview", {
		inspectionKind: "quality",
	})
	expect(previewStatus).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: 50_000_000 })
})

test("a repository over the limit with no pick is refused with its modules, so the dialog opens the picker", async () => {
	// 60,000,000 measured bytes and no module picked
	tree = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 57_000_000)]
	expect(await postInspectionTopic("/inspection-topics/preview", {})).toEqual([
		422,
		{
			refusal: "overSizeLimit",
			modules: [
				{ path: "apps/api", inspectableBytes: 3_000_000 },
				{ path: "apps/web", inspectableBytes: 57_000_000 },
			],
			inspectableBytes: 60_000_000,
		},
	])

	// a pick at or under the limit passes
	expect((await postInspectionTopic("/inspection-topics/preview", { modulePaths: ["apps/api"] }))[0]).toBe(200)
})

test("a create with a title and tags writes them in place of the default title", async () => {
	const [status] = await postInspectionTopic("/inspection-topics", { name: " Shop speed ", tags: ["perf"] })
	expect(status).toBe(200)
	const topicInsert = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "topics"'))
	expect(topicInsert?.values).toEqual(expect.arrayContaining(["Shop speed", '{"perf"}']))
	expect(topicInsert?.values).not.toContain("Shop Performance inspection")
})

test("a create writes the Topic, its Inspection Repository, and its first Inspection together, then starts it", async () => {
	// the create, with the picked paths out of order and repeated
	const [status, body] = await postInspectionTopic("/inspection-topics", {
		modulePaths: ["apps/web", "apps/api", "apps/web"],
	})
	expect(status).toBe(200)
	expect(body).toEqual({ topicId: expect.any(String), inspectionId: "inspection-1" })

	// the invite-only Topic, its podcast on, the default name, and the inspection kind
	const topicInsert = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "topics"'))
	expect(topicInsert?.values).toEqual(expect.arrayContaining(["Shop Performance inspection", "invite", "performance"]))
	expect(topicInsert?.values).toContain(
		"A Performance inspection of the GitHub repository acme/shop. The repository describes itself as: A shop",
	)

	// the Inspection Repository with the sorted module paths and their measured size
	const repositoryInsert = sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "topic_repositories"'),
	)
	expect(repositoryInsert?.values).toEqual(expect.arrayContaining([42, "acme", "shop", "main", "public", 14_800_000]))
	expect(repositoryInsert?.values).toContain('{"apps/api","apps/web"}')
	expect(repositoryInsert?.values).toContain("anthropicPremium")

	// the first Inspection's running row as a creation, then its reservation and workflow at the estimate
	const inspectionInsert = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "inspections"'))
	expect(inspectionInsert?.values).toEqual(expect.arrayContaining(["creation", "running", userId]))
	expect(reserveSpy).toHaveBeenCalledWith({
		inspectionId: "inspection-1",
		topicId: (body as { topicId: string }).topicId,
		ownerId: userId,
		inspectionKind: "performance",
		estimateCents: 18660,
	})

	// no Source and no Scan
	const writesSourceOrScan = sentQueries.some(
		(sentQuery) =>
			sentQuery.text.startsWith('insert into "sources"') || sentQuery.text.startsWith('insert into "scans"'),
	)
	expect(writesSourceOrScan).toBe(false)
})

test("a duplicate that raced past the check is refused at the unique index", async () => {
	failingInsertTable = "topic_repositories"
	expect(await postInspectionTopic("/inspection-topics", {})).toEqual([409, { refusal: "duplicate" }])
	expect(reserveSpy).not.toHaveBeenCalled()
})

test("the suggested Code Quality title includes the repository name", async () => {
	// A preview creates no Topic and leaves the owner free to rename it.
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "quality" })
	expect(status).toBe(200)
	expect(preview).toMatchObject({ topicName: expect.stringMatching(/.+ Code Quality inspection$/) })
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("rolling back Quality refuses requests before repository access", async () => {
	// Simulate a rollback without changing the production setting.
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(false)
	const [status] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "quality" })
	expect(status).not.toBe(200)
	expect(readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("rolling back Security refuses requests before repository access", async () => {
	// Simulate a Security rollback without changing the production setting.
	spyOn(rollout, "isInspectionEnabled").mockImplementation((inspectionKind) => inspectionKind !== "security")
	expect((await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" }))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", { inspectionKind: "security" }))[0]).toBe(503)
	expect(readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a public Security request is created private, as a private repository's is", async () => {
	// Security switched on for the test, and a request that asks for a public Topic
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	const [status] = await postInspectionTopic("/inspection-topics", { inspectionKind: "security", visibility: "public" })
	expect(status).toBe(200)

	// the Topic row is private and never public
	const topicInsert = sentQueries.find(({ text }) => text.startsWith('insert into "topics"'))
	expect(topicInsert?.values).toContain("private")
	expect(topicInsert?.values).not.toContain("public")
})

test("a Growth Security preview starts at the plan's weekly frequency and offers no choice", async () => {
	// an owner on Growth, whose plan reads Security weekly
	ownerPlan = "enterpriseGrowth"
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" })
	expect(status).toBe(200)
	expect(preview).toMatchObject({ frequency: "weekly" })
	expect(preview).not.toHaveProperty("canScheduleWeekly")

	// a Growth Performance preview starts monthly with the weekly choice
	const [, performancePreview] = await postInspectionTopic("/inspection-topics/preview", {})
	expect(performancePreview).toMatchObject({ frequency: "monthly", canScheduleWeekly: true })
})

test("Security needs paid inspections even for a preview, while other kinds can estimate", async () => {
	// an account without paid inspections
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	gateSpy.mockResolvedValue(false)
	expect(await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" })).toEqual([
		403,
		{ refusal: "planWithoutInspections" },
	])
	expect(readerCalls).toHaveLength(0)

	// a Performance estimate still works without the plan
	expect((await postInspectionTopic("/inspection-topics/preview", {}))[0]).toBe(200)
})

test("Security refuses a platform model other than Claude Opus past the admin gate, and stores Opus by default", async () => {
	// the create gate passes as it does for an admin, and Fable and both OpenAI models are still refused with no write,
	// by the preview and by the create
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	for (const inspectionTopicPath of ["/inspection-topics/preview", "/inspection-topics"] as const) {
		for (const inspectionModel of ["anthropicPremium", "openaiStandard", "openaiPremium"]) {
			const [status, refusal] = await postInspectionTopic(inspectionTopicPath, {
				inspectionKind: "security",
				inspectionModel,
			})
			expect([status, refusal]).toEqual([400, { refusal: "securityModelUnavailable" }])
		}
	}

	// none of them read the repository or wrote a Topic
	expect(readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// no model named stores Claude Opus on the Inspection Repository
	expect((await postInspectionTopic("/inspection-topics", { inspectionKind: "security" }))[0]).toBe(200)
	const repositoryInsert = sentQueries.find(({ text }) => text.startsWith('insert into "topic_repositories"'))
	expect(repositoryInsert?.values).toContain("anthropicStandard")
})

test("an own-key Security inspection names the account's Opus model or is refused without one", async () => {
	// an account whose own key serves Claude Opus
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	spyOn(inspectionExecution, "loadInspectionPayer").mockResolvedValue("customer")
	const grantSpy = spyOn(inspectionExecution, "customerInspectionGrant").mockResolvedValue({
		modelId: "claude-opus-5-5",
	} as Awaited<ReturnType<typeof inspectionExecution.customerInspectionGrant>>)
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" })
	expect(preview).toMatchObject({ isUsingCustomerModel: true, customerModelId: "claude-opus-5-5" })
	expect(grantSpy).toHaveBeenCalledWith(userId, expect.anything(), "security")

	// an account with no allowed Opus model, such as an OpenAI key, is refused before any read
	grantSpy.mockResolvedValue(null)
	readerCalls = []
	const [status, refusal] = await postInspectionTopic("/inspection-topics", { inspectionKind: "security" })
	expect(status).toBe(400)
	expect(refusal).toMatchObject({ refusal: "securityModelUnavailable" })
	expect(readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a manifest alone never enables an unsupported selection", async () => {
	tree = [
		{ path: "package.json", size: 30 },
		{ path: "app.py", size: 100 },
	]
	const [, refusal] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "upgrades" })
	expect(refusal).toMatchObject({ refusal: "unsupportedStack" })
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("Tech Stack defaults to monthly and an Enterprise owner can choose weekly", async () => {
	tree = [
		{ path: "package.json", size: 100 },
		{ path: "src/export.ts", size: 200 },
	]

	// the preview checks the repository and Topic limits, and starts monthly with the weekly choice
	const request = { inspectionKind: "upgrades" }
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(status).toBe(200)
	expect(preview).toMatchObject({ frequency: "monthly", canScheduleWeekly: true, estimateCents: 900 })
	expect(repositoryLimitSpy).toHaveBeenCalled()
	expect(topicsRemainingSpy).toHaveBeenCalled()

	// a create that chooses weekly stores it and reserves the estimate
	expect((await postInspectionTopic("/inspection-topics", { ...request, scheduledFrequency: "weekly" }))[0]).toBe(200)
	const repository = sentQueries.find(({ text }) => text.startsWith('insert into "topic_repositories"'))
	expect(repository?.values).toContain("weekly")
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ inspectionKind: "upgrades", estimateCents: 900 }))
})

for (const inspectionKind of ["performance", "quality", "upgrades"]) {
	test(`a new ${inspectionKind} inspection stores monthly without an explicit choice`, async () => {
		// the default applies to older clients and to the dialog before any frequency change
		tree = [
			{ path: "package.json", size: 100 },
			{ path: "src/export.ts", size: 200 },
		]
		expect((await postInspectionTopic("/inspection-topics", { inspectionKind }))[0]).toBe(200)
		const repository = sentQueries.find(({ text }) => text.startsWith('insert into "topic_repositories"'))
		expect(repository?.values).toContain("monthly")
	})
}

test("a weekly request cannot exceed the owner's plan", async () => {
	// weekly Performance requires Growth or Scale
	expect((await postInspectionTopic("/inspection-topics", { scheduledFrequency: "weekly" }))[0]).toBe(200)
	const repository = sentQueries.find(({ text }) => text.startsWith('insert into "topic_repositories"'))
	expect(repository?.values).toContain("monthly")
})

test("all plans can estimate every inspection kind but only eligible owners can start", async () => {
	// Even zero plan limits must allow setup, workspace selection and a fresh estimate.
	tree = [
		{ path: "package.json", size: 100 },
		{ path: "src/export.ts", size: 200 },
	]

	// the plan gate, the Topic limit, and the repository limit all refuse
	gateSpy.mockResolvedValue(false)
	topicsRemainingSpy.mockResolvedValue(0)
	repositoryLimitSpy.mockResolvedValue(true)
	for (const inspectionKind of ["performance", "quality", "upgrades"]) {
		// each kind still previews with an estimate
		const request = { inspectionKind }
		const [status, preview] = await postInspectionTopic("/inspection-topics/preview", request)
		expect(status).toBe(200)
		expect(preview).toMatchObject({
			estimateCents: expect.any(Number),
			topicName: expect.stringContaining("inspection"),
		})
		const reads = readerCalls.length
		expect(await postInspectionTopic("/inspection-topics", request)).toEqual([
			403,
			{ refusal: "planWithoutInspections" },
		])
		expect(readerCalls).toHaveLength(reads)
	}
	expect(startCheckSpy).not.toHaveBeenCalled()
	expect(reserveSpy).not.toHaveBeenCalled()
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("mixed repositories require an explicit supported workspace selection before creation", async () => {
	tree = [
		{ path: "package.json", size: 31 },
		{ path: "apps/shop/package.json", size: 100 },
		{ path: "apps/shop/index.ts", size: 50 },
		{ path: "apps/legacy/package.json", size: 20 },
		{ path: "apps/legacy/main.go", size: 300 },
	]
	const request = { inspectionKind: "upgrades" }
	const [status, refusal] = await postInspectionTopic("/inspection-topics", request)
	expect(status).toBe(422)
	expect(refusal).toMatchObject({ refusal: "unsupportedStack", unsupportedWorkspaces: ["apps/legacy"] })
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect(startCheckSpy).not.toHaveBeenCalled()

	// picking only the supported workspace previews and creates
	const supported = { ...request, modulePaths: ["apps/shop"] }
	expect((await postInspectionTopic("/inspection-topics/preview", supported))[0]).toBe(200)
	expect((await postInspectionTopic("/inspection-topics", supported))[0]).toBe(200)
})
