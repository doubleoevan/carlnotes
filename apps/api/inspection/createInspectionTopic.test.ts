// A signed-in reader can estimate on any plan. An ineligible create makes no repository request. The
// create writes the Topic, its Inspection Repository, and its first Inspection, then starts it
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import * as inspectionExecution from "@carlnotes/db/inspectionExecution"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import {
	hasWrittenInspectionTopic,
	postInspectionTopic,
	REPOSITORY_URL,
	restoreCreateInspectionTopic,
	SHOP_TREE,
	stubbedInspectionTopicCreate,
	stubCreateInspectionTopic,
	toFakeReader,
} from "./createInspectionTopicTestFixtures"
import { inspectionsRoute } from "./inspectionsRoute"

// a user on the plan with Topics and repositories left, a public repository, and a start that passes
beforeEach(stubCreateInspectionTopic)

// put the pool and the spies back
afterEach(restoreCreateInspectionTopic)

test("a failed default branch read returns unavailable without writing a Topic", async () => {
	const reader = toFakeReader()
	spyOn(reader, "readDefaultBranchCommit").mockRejectedValue(new RepositoryReadError("failed", "GitHub unavailable"))
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockReturnValue(reader)

	// Preview and creation share the same temporary failure response.
	expect((await postInspectionTopic("/inspection-topics/preview", {}))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", {}))[0]).toBe(503)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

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
	stubbedInspectionTopicCreate.gateSpy.mockResolvedValue(false)
	expect(await postInspectionTopic("/inspection-topics", {})).toEqual([403, { refusal: "planWithoutInspections" }])
	expect(stubbedInspectionTopicCreate.gateSpy).toHaveBeenCalledWith(
		stubbedInspectionTopicCreate.userId,
		"inspection:create",
	)
	stubbedInspectionTopicCreate.gateSpy.mockResolvedValue(true)
	expect(await postInspectionTopic("/inspection-topics", { repositoryUrl: "https://gitlab.com/acme/shop" })).toEqual([
		422,
		{ refusal: "notGitHubRepositoryUrl" },
	])

	// an unknown inspection kind fails the payload
	expect((await postInspectionTopic("/inspection-topics", { inspectionKind: "accessibility" }))[0]).toBe(400)
	expect(stubbedInspectionTopicCreate.readerCalls).toEqual([])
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
	stubbedInspectionTopicCreate.repository = { ...SHOP_REPOSITORY, githubName: "bean-market_v2" }
	const [, beanMarketPreview] = await postInspectionTopic("/inspection-topics/preview", {})
	expect(beanMarketPreview).toMatchObject({ topicName: "Bean Market V2 Performance inspection" })
	stubbedInspectionTopicCreate.repository = SHOP_REPOSITORY

	// apps/api alone: 3,000,000 bytes, about $45.00
	const [, apiPreview] = await postInspectionTopic("/inspection-topics/preview", { modulePaths: ["apps/api"] })
	expect(apiPreview).toMatchObject({ inspectableBytes: 3_000_000, estimateCents: 4500 })

	// the start gate saw that estimate as a creation's, and nothing was written, reserved, or started
	expect(stubbedInspectionTopicCreate.startCheckSpy).toHaveBeenLastCalledWith({
		ownerId: stubbedInspectionTopicCreate.userId,
		inspectionPayer: "platform",
		trigger: "creation",
		inspectionKind: "performance",
		estimateCents: 4500,
		isRepositoryPaused: false,
	})
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
})

test("the server prices the selected AI model and rejects a mismatched amount or unknown model", async () => {
	// a three megabyte selection costs $45 on Fable and $23.74 on Sol, whose bytes past 1,088,000 cost twice as much
	const request = { modulePaths: ["apps/api"], inspectionModel: "openaiStandard" }
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(preview).toMatchObject({ estimateCents: 2374 })
	expect((await postInspectionTopic("/inspection-topics", { ...request, expectedEstimateCents: 4500 }))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", { inspectionModel: "unknown" }))[0]).toBe(400)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// the repository keeps the model and the reservation uses the confirmed estimate
	expect((await postInspectionTopic("/inspection-topics", { ...request, expectedEstimateCents: 2374 }))[0]).toBe(200)
	const repository = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
		text.startsWith('insert into "topic_repositories"'),
	)
	expect(repository?.values).toContain("openaiStandard")
	expect(stubbedInspectionTopicCreate.reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ estimateCents: 2374 }))
})

test("a connected owner keeps their own model even when the first preview is over budget", async () => {
	// The model sent by a platform client cannot override the connected provider.
	spyOn(inspectionExecution, "loadInspectionPayer").mockResolvedValue("customer")
	const request = { modulePaths: ["apps/api"], inspectionModel: "openaiStandard" }
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(preview).toMatchObject({ isUsingCustomerModel: true, estimateCents: 4500 })

	// A first refusal has no successful preview to tell the picker which provider applies.
	stubbedInspectionTopicCreate.startCheckSpy.mockResolvedValue({ status: "refused", refusal: "short", shortCents: 50 })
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
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
})

test("a changed commit or estimate requires a fresh preview before writes or reservations", async () => {
	// Reject either change independently, including a cheaper estimate on the same commit.
	for (const payload of [{ expectedCommitSha: "abc9876" }, { expectedEstimateCents: 18661 }]) {
		expect((await postInspectionTopic("/inspection-topics", payload))[0]).toBe(503)
		expect(hasWrittenInspectionTopic()).toBe(false)
		expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
	}
})

test("an eligible owner sees repository and budget refusals in the preview before any write", async () => {
	// each refusal's setup and its status and body
	const refusalCases: { setUp: () => void; payload?: Record<string, unknown>; status: number; body: unknown }[] = [
		{
			setUp: () => stubbedInspectionTopicCreate.topicsRemainingSpy.mockResolvedValue(0),
			status: 403,
			body: { refusal: "overTopicLimit" },
		},
		{
			setUp: () => {
				stubbedInspectionTopicCreate.repository = new RepositoryReadError("notFound", "not found")
			},
			status: 422,
			body: { refusal: "notFound" },
		},
		{
			setUp: () => {
				stubbedInspectionTopicCreate.repository = { ...SHOP_REPOSITORY, visibility: "private" }
			},
			status: 422,
			body: { refusal: "notPublic" },
		},
		{
			setUp: () => {
				stubbedInspectionTopicCreate.repository = { ...SHOP_REPOSITORY, isArchived: true }
			},
			status: 422,
			body: { refusal: "archived" },
		},
		{
			setUp: () => stubbedInspectionTopicCreate.repositoryLimitSpy.mockResolvedValue(true),
			status: 403,
			body: { refusal: "overRepositoryLimit" },
		},
		{
			setUp: () => {
				stubbedInspectionTopicCreate.duplicateRows = [["topic-0"]]
			},
			status: 409,
			body: { refusal: "duplicate" },
		},
		{
			setUp: () => {
				stubbedInspectionTopicCreate.tree = [...SHOP_TREE, { path: "data/archive.bin", size: 1_100_000_000 }]
			},
			status: 422,
			body: { refusal: "overTreeLimit" },
		},
		{ setUp: () => {}, payload: { modulePaths: ["apps/admin"] }, status: 422, body: { refusal: "unknownModulePath" } },
		{
			setUp: () => {
				stubbedInspectionTopicCreate.tree = [
					...toFolderFiles("apps/api", 3_000_000),
					...toFolderFiles("apps/web", 51_000_000),
				]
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
			setUp: () => stubbedInspectionTopicCreate.startCheckSpy.mockResolvedValue(startRefusal),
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
		stubbedInspectionTopicCreate.repository = SHOP_REPOSITORY
		stubbedInspectionTopicCreate.tree = SHOP_TREE
		stubbedInspectionTopicCreate.duplicateRows = []
		stubbedInspectionTopicCreate.topicsRemainingSpy.mockResolvedValue(3)
		stubbedInspectionTopicCreate.repositoryLimitSpy.mockResolvedValue(false)
		stubbedInspectionTopicCreate.startCheckSpy.mockResolvedValue(null)
	}

	// no refusal reserved or started anything
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
})

test("a whole repository at the 50 MB limit can be previewed without picking modules", async () => {
	// Quality includes tests that can take a monorepo beyond the previous limit.
	stubbedInspectionTopicCreate.tree = [
		...toFolderFiles("apps/api", 30_000_000),
		...toFolderFiles("apps/web", 20_000_000),
	]
	const [previewStatus, preview] = await postInspectionTopic("/inspection-topics/preview", {
		inspectionKind: "quality",
	})
	expect(previewStatus).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: 50_000_000 })
})

test("a repository over the limit with no pick is refused with its modules, so the dialog opens the picker", async () => {
	// 60,000,000 measured bytes and no module picked
	stubbedInspectionTopicCreate.tree = [
		...toFolderFiles("apps/api", 3_000_000),
		...toFolderFiles("apps/web", 57_000_000),
	]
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
	const topicInsert = stubbedInspectionTopicCreate.sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "topics"'),
	)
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
	const topicInsert = stubbedInspectionTopicCreate.sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "topics"'),
	)
	expect(topicInsert?.values).toEqual(expect.arrayContaining(["Shop Performance inspection", "invite", "performance"]))
	expect(topicInsert?.values).toContain(
		"A Performance inspection of the GitHub repository acme/shop. The repository describes itself as: A shop",
	)

	// the Inspection Repository with the sorted module paths and their measured size
	const repositoryInsert = stubbedInspectionTopicCreate.sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "topic_repositories"'),
	)
	expect(repositoryInsert?.values).toEqual(expect.arrayContaining([42, "acme", "shop", "main", "public", 14_800_000]))
	expect(repositoryInsert?.values).toContain('{"apps/api","apps/web"}')
	expect(repositoryInsert?.values).toContain("anthropicPremium")

	// the first Inspection's running row as a creation, then its reservation and workflow at the estimate
	const inspectionInsert = stubbedInspectionTopicCreate.sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "inspections"'),
	)
	expect(inspectionInsert?.values).toEqual(
		expect.arrayContaining(["creation", "running", stubbedInspectionTopicCreate.userId]),
	)
	expect(stubbedInspectionTopicCreate.reserveSpy).toHaveBeenCalledWith({
		inspectionId: "inspection-1",
		topicId: (body as { topicId: string }).topicId,
		ownerId: stubbedInspectionTopicCreate.userId,
		inspectionKind: "performance",
		estimateCents: 18660,
	})

	// no Source and no Scan
	const writesSourceOrScan = stubbedInspectionTopicCreate.sentQueries.some(
		(sentQuery) =>
			sentQuery.text.startsWith('insert into "sources"') || sentQuery.text.startsWith('insert into "scans"'),
	)
	expect(writesSourceOrScan).toBe(false)
})

test("a duplicate that raced past the check is refused at the unique index", async () => {
	stubbedInspectionTopicCreate.failingInsertTable = "topic_repositories"
	expect(await postInspectionTopic("/inspection-topics", {})).toEqual([409, { refusal: "duplicate" }])
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
})
