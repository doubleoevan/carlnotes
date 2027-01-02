// each inspection kind's create rules: Quality's title and rollback, Security's rollback, privacy, plan, model, and own
// key, Tech Stack's supported stack and workspaces, the scheduled frequency each kind stores, and the estimate every
// plan may read
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import * as rollout from "@carlnotes/contracts/enums"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import {
	hasWrittenInspectionTopic,
	postInspectionTopic,
	restoreCreateInspectionTopic,
	stubbedInspectionTopicCreate,
	stubCreateInspectionTopic,
} from "./createInspectionTopicTestFixtures"

// a user on the plan with Topics and repositories left, a public repository, and a start that passes
beforeEach(stubCreateInspectionTopic)

// put the pool and the spies back
afterEach(restoreCreateInspectionTopic)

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
	expect(stubbedInspectionTopicCreate.readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("rolling back Security refuses requests before repository access", async () => {
	// Simulate a Security rollback without changing the production setting.
	spyOn(rollout, "isInspectionEnabled").mockImplementation((inspectionKind) => inspectionKind !== "security")
	expect((await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" }))[0]).toBe(503)
	expect((await postInspectionTopic("/inspection-topics", { inspectionKind: "security" }))[0]).toBe(503)
	expect(stubbedInspectionTopicCreate.readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a public Security request is created private, as a private repository's is", async () => {
	// Security switched on for the test, and a request that asks for a public Topic
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	const [status] = await postInspectionTopic("/inspection-topics", { inspectionKind: "security", visibility: "public" })
	expect(status).toBe(200)

	// the Topic row is private and never public
	const topicInsert = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
		text.startsWith('insert into "topics"'),
	)
	expect(topicInsert?.values).toContain("private")
	expect(topicInsert?.values).not.toContain("public")
})

test("a Growth Security preview starts at the plan's weekly frequency and offers the choice", async () => {
	// an owner on Growth, whose plan reads Security weekly
	stubbedInspectionTopicCreate.ownerPlan = "enterpriseGrowth"
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" })
	expect(status).toBe(200)
	expect(preview).toMatchObject({ frequency: "weekly", canScheduleWeekly: true })

	// a Growth Performance preview starts monthly with the weekly choice
	const [, performancePreview] = await postInspectionTopic("/inspection-topics/preview", {})
	expect(performancePreview).toMatchObject({ frequency: "monthly", canScheduleWeekly: true })
})

test("Security needs paid inspections even for a preview, while other kinds can estimate", async () => {
	// an account without paid inspections
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	stubbedInspectionTopicCreate.gateSpy.mockResolvedValue(false)
	expect(await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" })).toEqual([
		403,
		{ refusal: "planWithoutInspections" },
	])
	expect(stubbedInspectionTopicCreate.readerCalls).toHaveLength(0)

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
	expect(stubbedInspectionTopicCreate.readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)

	// no model named stores Claude Opus on the Inspection Repository
	expect((await postInspectionTopic("/inspection-topics", { inspectionKind: "security" }))[0]).toBe(200)
	const repositoryInsert = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
		text.startsWith('insert into "topic_repositories"'),
	)
	expect(repositoryInsert?.values).toContain("anthropicStandard")
})

test("an own-key Security inspection names the account's Opus model or is refused without one", async () => {
	// an account whose own key serves Claude Opus
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue("customer")
	const grantSpy = spyOn(inspectionBillingPin, "customerInspectionGrant").mockResolvedValue({
		modelId: "claude-opus-5-5",
	} as Awaited<ReturnType<typeof inspectionBillingPin.customerInspectionGrant>>)
	const [, preview] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "security" })
	expect(preview).toMatchObject({ isUsingCustomerModel: true, customerModelId: "claude-opus-5-5" })
	expect(grantSpy).toHaveBeenCalledWith(stubbedInspectionTopicCreate.userId, expect.anything(), "security")

	// an account with no allowed Opus model, such as an OpenAI key, is refused before any read
	grantSpy.mockResolvedValue(null)
	stubbedInspectionTopicCreate.readerCalls = []
	const [status, refusal] = await postInspectionTopic("/inspection-topics", { inspectionKind: "security" })
	expect(status).toBe(400)
	expect(refusal).toMatchObject({ refusal: "securityModelUnavailable" })
	expect(stubbedInspectionTopicCreate.readerCalls).toHaveLength(0)
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a manifest alone never enables an unsupported selection", async () => {
	stubbedInspectionTopicCreate.tree = [
		{ path: "package.json", size: 30 },
		{ path: "app.py", size: 100 },
	]
	const [, refusal] = await postInspectionTopic("/inspection-topics/preview", { inspectionKind: "upgrades" })
	expect(refusal).toMatchObject({ refusal: "unsupportedStack" })
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("a Go module with its go.mod previews and starts, and one without it is refused", async () => {
	// a Go module with no package.json anywhere in the repository
	const request = { inspectionKind: "upgrades" }
	stubbedInspectionTopicCreate.tree = [
		{ path: "go.mod", size: 100 },
		{ path: "cmd/gateway/main.go", size: 200 },
	]
	expect((await postInspectionTopic("/inspection-topics/preview", request))[0]).toBe(200)
	expect((await postInspectionTopic("/inspection-topics", request))[0]).toBe(200)

	// a picked folder keeps the root go.mod that its files belong to
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", {
		...request,
		modulePaths: ["cmd"],
	})
	expect(status).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: 300 })

	// Go source with no go.mod declares no packages
	stubbedInspectionTopicCreate.tree = [{ path: "cmd/gateway/main.go", size: 200 }]
	const [, refusal] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(refusal).toMatchObject({ refusal: "unsupportedStack" })
})

test("a Cargo package with its Cargo.toml previews and starts, and Rust source without one is refused", async () => {
	// a Cargo workspace with no package.json anywhere in the repository
	const request = { inspectionKind: "upgrades" }
	stubbedInspectionTopicCreate.tree = [
		{ path: "Cargo.toml", size: 100 },
		{ path: "Cargo.lock", size: 900 },
		{ path: "crates/api/Cargo.toml", size: 50 },
		{ path: "crates/api/src/main.rs", size: 200 },
	]
	expect((await postInspectionTopic("/inspection-topics/preview", request))[0]).toBe(200)
	expect((await postInspectionTopic("/inspection-topics", request))[0]).toBe(200)

	// a picked folder keeps the workspace root that its member inherits from. the lock is no source
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", {
		...request,
		modulePaths: ["crates"],
	})
	expect(status).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: 350 })

	// Rust source with a lockfile and no Cargo.toml declares no packages
	stubbedInspectionTopicCreate.tree = [
		{ path: "Cargo.lock", size: 900 },
		{ path: "src/main.rs", size: 200 },
	]
	const [, refusal] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(refusal).toMatchObject({ refusal: "unsupportedStack" })
})

test("a Maven module and a Gradle project preview and start, and Java source with no build file is refused", async () => {
	// a Maven module beside a Gradle project, with a build wrapper that is no source
	const request = { inspectionKind: "upgrades" }
	stubbedInspectionTopicCreate.tree = [
		{ path: "orders/pom.xml", size: 100 },
		{ path: "orders/src/main/java/com/acme/Order.java", size: 200 },
		{ path: "worker/gradlew", size: 5_000 },
		{ path: "worker/build.gradle.kts", size: 50 },
		{ path: "worker/src/main/kotlin/com/acme/Worker.kt", size: 150 },
	]
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(status).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: 500 })
	expect((await postInspectionTopic("/inspection-topics", request))[0]).toBe(200)

	// each kind of build file is enough by itself
	for (const buildFilePath of ["pom.xml", "build.gradle", "build.gradle.kts"]) {
		stubbedInspectionTopicCreate.tree = [
			{ path: buildFilePath, size: 100 },
			{ path: "src/main/java/com/acme/Order.java", size: 200 },
		]
		expect((await postInspectionTopic("/inspection-topics/preview", request))[1]).toMatchObject({
			inspectableBytes: 300,
		})
		expect((await postInspectionTopic("/inspection-topics", request))[0]).toBe(200)
	}

	// Java source with no build file declares no packages
	stubbedInspectionTopicCreate.tree = [{ path: "src/main/java/com/acme/Order.java", size: 200 }]
	const [, refusal] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(refusal).toMatchObject({ refusal: "unsupportedStack" })
})

test("a Composer project previews and starts, and PHP source with no composer.json is refused", async () => {
	// a project with its installed packages and its credentials, which are no source
	const inspectionRequest = { inspectionKind: "upgrades" }
	stubbedInspectionTopicCreate.tree = [
		{ path: "composer.json", size: 100 },
		{ path: "composer.lock", size: 90_000 },
		{ path: "auth.json", size: 80 },
		{ path: "app/Models/Order.php", size: 200 },
		{ path: "vendor/acme/tools/src/Tool.php", size: 7_000 },
	]
	const [responseStatus, inspectionPreview] = await postInspectionTopic("/inspection-topics/preview", inspectionRequest)
	expect(responseStatus).toBe(200)
	expect(inspectionPreview).toMatchObject({ inspectableBytes: 300 })
	expect((await postInspectionTopic("/inspection-topics", inspectionRequest))[0]).toBe(200)

	// PHP source with a lock and no composer.json declares no packages
	stubbedInspectionTopicCreate.tree = [
		{ path: "composer.lock", size: 90_000 },
		{ path: "app/Models/Order.php", size: 200 },
	]
	const [, inspectionRefusal] = await postInspectionTopic("/inspection-topics/preview", inspectionRequest)
	expect(inspectionRefusal).toMatchObject({ refusal: "unsupportedStack" })
})

test("a .NET project previews and starts, and C# source with no project file is refused", async () => {
	// a project with its central versions, its lock and its build output, which does not count
	const inspectionRequest = { inspectionKind: "upgrades" }
	stubbedInspectionTopicCreate.tree = [
		{ path: "Directory.Packages.props", size: 50 },
		{ path: "src/Api/Api.csproj", size: 100 },
		{ path: "src/Api/packages.lock.json", size: 900 },
		{ path: "src/Api/Program.cs", size: 200 },
		{ path: "src/Api/obj/project.assets.json", size: 7_000 },
	]
	const [responseStatus, inspectionPreview] = await postInspectionTopic("/inspection-topics/preview", inspectionRequest)
	expect(responseStatus).toBe(200)
	expect(inspectionPreview).toMatchObject({ inspectableBytes: 1_250 })
	expect((await postInspectionTopic("/inspection-topics", inspectionRequest))[0]).toBe(200)

	// C# source with central versions and no project file declares no packages
	stubbedInspectionTopicCreate.tree = [
		{ path: "Directory.Packages.props", size: 50 },
		{ path: "src/Api/Program.cs", size: 200 },
	]
	const [, inspectionRefusal] = await postInspectionTopic("/inspection-topics/preview", inspectionRequest)
	expect(inspectionRefusal).toMatchObject({ refusal: "unsupportedStack" })
})

test("a Bundler project previews and starts, and Ruby source with no Gemfile or gemspec is refused", async () => {
	// a project with its lock and its installed gems, which do not count
	const inspectionRequest = { inspectionKind: "upgrades" }
	for (const gemManifestPath of ["Gemfile", "gems.rb", "acme-billing.gemspec"]) {
		stubbedInspectionTopicCreate.tree = [
			{ path: gemManifestPath, size: 100 },
			{ path: "Gemfile.lock", size: 90_000 },
			{ path: "app/models/rental.rb", size: 200 },
			{ path: "vendor/bundle/ruby/3.4.0/gems/rack-3.2.4/lib/rack.rb", size: 7_000 },
		]
		const [responseStatus, inspectionPreview] = await postInspectionTopic(
			"/inspection-topics/preview",
			inspectionRequest,
		)
		expect(responseStatus).toBe(200)
		expect(inspectionPreview).toMatchObject({ inspectableBytes: 300 })
		expect((await postInspectionTopic("/inspection-topics", inspectionRequest))[0]).toBe(200)
	}

	// Ruby source with a lock and no Gemfile or gemspec declares no packages
	stubbedInspectionTopicCreate.tree = [
		{ path: "Gemfile.lock", size: 90_000 },
		{ path: "app/models/rental.rb", size: 200 },
	]
	const [, inspectionRefusal] = await postInspectionTopic("/inspection-topics/preview", inspectionRequest)
	expect(inspectionRefusal).toMatchObject({ refusal: "unsupportedStack" })
})

test("a repository with npm workspaces and a Go module starts one Inspection of both", async () => {
	// the Go module is outside every npm workspace. the module belongs to the rest of the repository
	stubbedInspectionTopicCreate.tree = [
		{ path: "package.json", size: 31 },
		{ path: "apps/shop/package.json", size: 100 },
		{ path: "apps/shop/index.ts", size: 50 },
		{ path: "gateway/go.mod", size: 20 },
		{ path: "gateway/main.go", size: 300 },
	]
	const request = { inspectionKind: "upgrades" }
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(status).toBe(200)
	expect(preview).toMatchObject({ inspectableBytes: 501 })
	expect((await postInspectionTopic("/inspection-topics", request))[0]).toBe(200)
})

test("Tech Stack defaults to monthly and an Enterprise owner can choose weekly", async () => {
	stubbedInspectionTopicCreate.tree = [
		{ path: "package.json", size: 100 },
		{ path: "src/export.ts", size: 200 },
	]

	// the preview checks the repository and Topic limits, and starts monthly with the weekly choice
	const request = { inspectionKind: "upgrades" }
	const [status, preview] = await postInspectionTopic("/inspection-topics/preview", request)
	expect(status).toBe(200)
	expect(preview).toMatchObject({ frequency: "monthly", canScheduleWeekly: true, estimateCents: 500 })
	expect(stubbedInspectionTopicCreate.repositoryLimitSpy).toHaveBeenCalled()
	expect(stubbedInspectionTopicCreate.topicsRemainingSpy).toHaveBeenCalled()

	// a create that chooses weekly stores it and reserves the estimate
	expect((await postInspectionTopic("/inspection-topics", { ...request, scheduledFrequency: "weekly" }))[0]).toBe(200)
	const repository = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
		text.startsWith('insert into "topic_repositories"'),
	)
	expect(repository?.values).toContain("weekly")
	expect(stubbedInspectionTopicCreate.reserveSpy).toHaveBeenCalledWith(
		expect.objectContaining({ inspectionKind: "upgrades", estimateCents: 500 }),
	)
})

for (const inspectionKind of ["performance", "quality", "upgrades"]) {
	test(`a new ${inspectionKind} inspection stores monthly without an explicit choice`, async () => {
		// the default applies to older clients and to the dialog before any frequency change
		stubbedInspectionTopicCreate.tree = [
			{ path: "package.json", size: 100 },
			{ path: "src/export.ts", size: 200 },
		]
		expect((await postInspectionTopic("/inspection-topics", { inspectionKind }))[0]).toBe(200)
		const repository = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
			text.startsWith('insert into "topic_repositories"'),
		)
		expect(repository?.values).toContain("monthly")
	})
}

test("a weekly request cannot exceed the owner's plan", async () => {
	// weekly Performance requires Growth or Scale
	expect((await postInspectionTopic("/inspection-topics", { scheduledFrequency: "weekly" }))[0]).toBe(200)
	const repository = stubbedInspectionTopicCreate.sentQueries.find(({ text }) =>
		text.startsWith('insert into "topic_repositories"'),
	)
	expect(repository?.values).toContain("monthly")
})

test("all plans can estimate every inspection kind but only eligible owners can start", async () => {
	// Even zero plan limits must allow setup, workspace selection and a fresh estimate.
	stubbedInspectionTopicCreate.tree = [
		{ path: "package.json", size: 100 },
		{ path: "src/export.ts", size: 200 },
	]

	// the plan gate, the Topic limit, and the repository limit all refuse
	stubbedInspectionTopicCreate.gateSpy.mockResolvedValue(false)
	stubbedInspectionTopicCreate.topicsRemainingSpy.mockResolvedValue(0)
	stubbedInspectionTopicCreate.repositoryLimitSpy.mockResolvedValue(true)
	for (const inspectionKind of ["performance", "quality", "upgrades"]) {
		// each kind still previews with an estimate
		const request = { inspectionKind }
		const [status, preview] = await postInspectionTopic("/inspection-topics/preview", request)
		expect(status).toBe(200)
		expect(preview).toMatchObject({
			estimateCents: expect.any(Number),
			topicName: expect.stringContaining("inspection"),
		})
		const reads = stubbedInspectionTopicCreate.readerCalls.length
		expect(await postInspectionTopic("/inspection-topics", request)).toEqual([
			403,
			{ refusal: "planWithoutInspections" },
		])
		expect(stubbedInspectionTopicCreate.readerCalls).toHaveLength(reads)
	}
	expect(stubbedInspectionTopicCreate.startCheckSpy).not.toHaveBeenCalled()
	expect(stubbedInspectionTopicCreate.reserveSpy).not.toHaveBeenCalled()
	expect(hasWrittenInspectionTopic()).toBe(false)
})

test("mixed repositories require an explicit supported workspace selection before creation", async () => {
	stubbedInspectionTopicCreate.tree = [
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
	expect(stubbedInspectionTopicCreate.startCheckSpy).not.toHaveBeenCalled()

	// picking only the supported workspace previews and creates
	const supported = { ...request, modulePaths: ["apps/shop"] }
	expect((await postInspectionTopic("/inspection-topics/preview", supported))[0]).toBe(200)
	expect((await postInspectionTopic("/inspection-topics", supported))[0]).toBe(200)
})
