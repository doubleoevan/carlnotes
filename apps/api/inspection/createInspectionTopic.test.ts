// A signed-in reader can estimate on any plan. An ineligible create makes no repository request. The
// create writes the Topic, its Inspection Repository, and its first Inspection, then starts it
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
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
	// Compare the whole repository with a single workspace at the same rate.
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
			canUseSharedReads: false,
			inspectableFileCount: 76,
			inspectableBytes: 14_800_000,
			estimateCents: 43948,
			estimateLowCents: 32289,
			estimateHighCents: 56844,
			overBudgetCents: 43748,
			defaultInspectionModel: "anthropicStandard",
		},
	])

	// a name with dashes and underscores reads as capitalized words
	stubbedInspectionTopicCreate.repository = { ...SHOP_REPOSITORY, githubName: "bean-market_v2" }
	const [, beanMarketPreview] = await postInspectionTopic("/inspection-topics/preview", {})
	expect(beanMarketPreview).toMatchObject({ topicName: "Bean Market V2 Performance inspection" })
	stubbedInspectionTopicCreate.repository = SHOP_REPOSITORY

	// Check the smaller quote against the selected workspace.
	const [, apiPreview] = await postInspectionTopic("/inspection-topics/preview", { modulePaths: ["apps/api"] })
	expect(apiPreview).toMatchObject({ inspectableBytes: 3_000_000, estimateCents: 9081 })

	// the start gate saw that estimate as a creation's, and nothing was written, reserved, or started
	expect(stubbedInspectionTopicCreate.startCheckSpy).toHaveBeenLastCalledWith({
		topicOwnerId: stubbedInspectionTopicCreate.userId,
		billedUserId: stubbedInspectionTopicCreate.userId,
		inspectionPayer: "platform",
		trigger: "creation",
		isPreview: true,
		inspectionKind: "performance",
		estimateCents: 9081,
		isRepositoryPaused: false,
	})
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
})

test("the server prices the selected AI model and rejects a mismatched amount or unknown model", async () => {
	// Match the effective reader and script rates at admission.
	const request = { modulePaths: ["apps/api"], inspectionModel: "openaiStandard" }
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(preview).toMatchObject({ estimateCents: 4679 })
	expect((await postInspectionTopic("/inspection-topics", { ...request, expectedEstimateCents: 9081 }))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", { inspectionModel: "unknown" }))[0]).toBe(400)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// the repository keeps the model and the reservation uses the confirmed estimate
	expect((await postInspectionTopic("/inspection-topics", { ...request, expectedEstimateCents: 4679 }))[0]).toBe(200)
	const repository = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
		text.startsWith('insert into "topic_repositories"'),
	)
	expect(repository?.values).toContain("openaiStandard")
	expect(stubbedInspectionTopicCreate.reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ estimateCents: 4679 }))
})

test("a default of Claude Opus estimates and stores Opus for an omitted model, and an owner's pick of Fable stays Fable", async () => {
	// development's default, Claude Opus
	const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL"])
	Bun.env.DEFAULT_INSPECTION_MODEL = "anthropicStandard"
	try {
		// an omitted model reads and writes the script on Opus, and the preview names the default the picker shows
		const opusRequest = { modulePaths: ["apps/api"] }
		const [, opusPreview] = await postInspectionTopic("/inspection-topics/preview", opusRequest)
		expect(opusPreview).toMatchObject({ estimateCents: 9081, defaultInspectionModel: "anthropicStandard" })

		// a pick of Claude Fable reads on Fable while Opus still writes the script
		const fableRequest = { modulePaths: ["apps/api"], inspectionModel: "anthropicPremium" }
		const [, fablePreview] = await postInspectionTopic("/inspection-topics/preview", fableRequest)
		expect(fablePreview).toMatchObject({ estimateCents: 15810 })

		// each created Topic keeps the model of its estimate
		expect((await postInspectionTopic("/inspection-topics", { ...opusRequest, expectedEstimateCents: 9081 }))[0]).toBe(
			200,
		)
		expect(
			(await postInspectionTopic("/inspection-topics", { ...fableRequest, expectedEstimateCents: 15810 }))[0],
		).toBe(200)
		const [opusRepositoryInsert, fableRepositoryInsert] = stubbedInspectionTopicCreate.sentQueries.filter(({ text }) =>
			text.startsWith('insert into "topic_repositories"'),
		)
		expect(opusRepositoryInsert?.values).toContain("anthropicStandard")
		expect(fableRepositoryInsert?.values).toContain("anthropicPremium")
	} finally {
		restoreEnvSettings()
	}
})

test("a connected owner keeps their own model even when the first preview is over budget", async () => {
	// The model sent by a platform client cannot override the connected provider.
	spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue("customer")
	const request = { modulePaths: ["apps/api"], inspectionModel: "openaiStandard" }
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(preview).toMatchObject({ isUsingCustomerModel: true, estimateCents: 9081 })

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
	const inspectionRequest = { expectedEstimateCents: 43948, expectedInspectionPayer: "customer" }
	expect((await postInspectionTopic("/inspection-topics", inspectionRequest))[0]).toBe(503)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// A switch during creation must also stop before the first write.
	spyOn(inspectionBillingPin, "loadInspectionBillingPin").mockResolvedValue({ inspectionPayer: "customer" })
	expect(
		(await postInspectionTopic("/inspection-topics", { ...inspectionRequest, expectedInspectionPayer: "platform" }))[0],
	).toBe(503)
	expect(hasWrittenInspectionTopic()).toBe(false)
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
})

test("a changed commit or estimate requires a fresh preview before writes or reservations", async () => {
	// Reject either change independently, including a cheaper estimate on the same commit.
	for (const quoteFields of [{ expectedCommitSha: "abc9876" }, { expectedEstimateCents: 75080 }]) {
		expect((await postInspectionTopic("/inspection-topics", quoteFields))[0]).toBe(503)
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
		{ setUp: () => {}, payload: { modulePaths: ["apps/admin"] }, status: 422, body: { refusal: "unknownModulePath" } },
	]

	// the first Inspection's start refusals
	refusalCases.push(
		...(
			[
				[{ status: "refused", refusal: "budgetSpent" }, 402, { refusal: "budgetSpent" }],
				[
					{ status: "refused", refusal: "short", shortCents: 50 },
					402,
					{ refusal: "short", shortCents: 50, defaultInspectionModel: "anthropicStandard" },
				],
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

test("a whole repository at the size limit can be previewed without picking modules", async () => {
	// Quality includes tests. the tests can take a monorepo to the size limit
	stubbedInspectionTopicCreate.tree = [
		...toFolderFiles("apps/api", 30_000_000),
		...toFolderFiles("apps/web", INSPECTION_SIZE_LIMIT_BYTES - 30_000_000),
	]
	const [previewStatus, preview] = await postInspectionTopic("/inspection-topics/preview", {
		inspectionKind: "quality",
	})
	expect(previewStatus).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES })
})

test("a repository over the limit quotes only the files that fit, with optional workspaces", async () => {
	// include a large unrelated archive in the tree
	stubbedInspectionTopicCreate.tree = [
		...toFolderFiles("apps/api", 3_000_000),
		...toFolderFiles("apps/web", INSPECTION_SIZE_LIMIT_BYTES + 7_000_000),
		{ path: "data/file.bin", size: 1_100_000_000 },
	]
	const [status, body] = await postInspectionTopic("/inspection-topics/preview", {})
	expect(status).toBe(200)
	expect(body).toMatchObject({ inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES })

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

	// the invite-only Topic, its podcast on, the default name, its kind, and the inspection kind
	const topicInsert = stubbedInspectionTopicCreate.sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "topics"'),
	)
	expect(topicInsert?.values).toEqual(
		expect.arrayContaining(["Shop Performance inspection", "invite", "inspection", "performance"]),
	)
	expect(topicInsert?.values).toContain(
		"A Performance inspection of the GitHub repository acme/shop. The repository describes itself as: A shop",
	)

	// the Inspection Repository with the sorted module paths and their measured size
	const repositoryInsert = stubbedInspectionTopicCreate.sentQueries.find((sentQuery) =>
		sentQuery.text.startsWith('insert into "topic_repositories"'),
	)
	expect(repositoryInsert?.values).toEqual(expect.arrayContaining([42, "acme", "shop", "main", "public", 14_800_000]))
	expect(repositoryInsert?.values).toContain('{"apps/api","apps/web"}')
	expect(repositoryInsert?.values).toContain("anthropicStandard")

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
		billedUserId: stubbedInspectionTopicCreate.userId,
		inspectionKind: "performance",
		estimateCents: 43948,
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

test.each(["platform", "customer"] as const)(
	"refuse an unavailable Security model before a %s read or reservation",
	async (inspectionPayer) => {
		// Refuse even when the owner has an eligible connected model.
		spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue(inspectionPayer)
		const customerInspectionGrantSpy = spyOn(inspectionBillingPin, "customerInspectionGrant")
		for (const inspectionModel of [
			"anthropicPremium",
			"openaiPremium",
			"openaiStandard",
			"gemini4Carbon",
			"grok4_7",
			"grok4_6",
			"glm5_3",
		]) {
			for (const inspectionPath of ["/inspection-topics/preview", "/inspection-topics"] as const) {
				const [responseStatus] = await postInspectionTopic(inspectionPath, {
					inspectionKind: "security",
					inspectionModel,
				})
				expect(responseStatus).toBe(400)
			}
		}
		// Keep rejected previews and starts side-effect free.
		expect(customerInspectionGrantSpy).not.toHaveBeenCalled()
		expect(stubbedInspectionTopicCreate.readerCalls).toEqual([])
		expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
		expect(
			stubbedInspectionTopicCreate.sentQueries.some((sentQuery) => /^(insert|update|delete)/i.test(sentQuery.text)),
		).toBe(false)
	},
)

test("a qualified Opus selection has the same shared-read price at preview and creation", async () => {
	// Use the measured whole-file count, independent of Skill metadata.
	spyOn(aliases, "hasSharedReadDeployments").mockResolvedValue(true)
	const selection = { modulePaths: ["apps/api"], inspectionModel: "anthropicStandard" }
	const [, price] = await postInspectionTopic("/inspection-topics/preview", selection)
	expect(price).toMatchObject({
		inspectableFileCount: 16,
		canUseSharedReads: true,
		estimateCents: 3037,
		estimateLowCents: 2501,
		estimateHighCents: 3630,
	})

	// Confirm the preview cost and check what admission actually received.
	const [status] = await postInspectionTopic("/inspection-topics", { ...selection, expectedEstimateCents: 3037 })
	expect(status).toBe(200)
	expect(stubbedInspectionTopicCreate.reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ estimateCents: 3037 }))
})
