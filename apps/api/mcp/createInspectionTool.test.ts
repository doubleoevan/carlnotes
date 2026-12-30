import { expect, spyOn, test } from "bun:test"
import * as rollout from "@carlnotes/contracts/enums"
import { INSPECTION_SIZE_LIMIT_BYTES, toInspectionSizeText } from "@carlnotes/contracts/inspections"
import * as createInspectionTopic from "../inspection/createInspectionTopic"
import {
	CONFIRMATION_PATTERN,
	callTool,
	ENTERPRISE_USER,
	FORGED_MODULE_PATH,
	REPOSITORY_URL,
	setUpInspectionToolTests,
	toStructured,
} from "./inspectionToolTestFixtures"
import { toRegisteredTools, toResultText, USER } from "./toolTestFixtures"

setUpInspectionToolTests()

test("create_inspection previews with a confirmation and fenced module paths, and creates only when confirmed", async () => {
	// a preview of two modules, one named like a closing delimiter, and a create that would succeed
	spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValue({
		status: "previewed",
		githubRepositoryId: 42,
		inspectionPreview: {
			githubOwner: "octo",
			githubName: "shop",
			topicName: "Shop Performance inspection",
			modules: [
				{ path: "apps/api", inspectableBytes: 3_000_000 },
				{ path: FORGED_MODULE_PATH, inspectableBytes: 1_000 },
			],
			inspectableBytes: 3_000_000,
			estimateCents: 2500,
			overBudgetCents: 1500,
		},
	})
	const createSpy = spyOn(createInspectionTopic, "createInspectionTopic").mockResolvedValue({
		status: "created",
		isStarted: true,
		topicId: "topic-new",
		inspectionId: "inspection-1",
	})

	// the preview creates nothing, and its module path stays inside the call's fence
	const createArguments = { repository_url: REPOSITORY_URL, inspection_kind: "performance", module_paths: ["apps/api"] }
	const previewResult = await callTool("create_inspection", createArguments, ENTERPRISE_USER)
	const previewText = toResultText(previewResult)
	const { confirmation, estimateCents, modules } = toStructured(previewResult)
	expect(createSpy).not.toHaveBeenCalled()
	expect(estimateCents).toBe(2500)
	expect(confirmation).toMatch(CONFIRMATION_PATTERN)

	// the estimate, the picked size against the limit, and the fence that closes once around each fenced text
	expect(previewText).toContain("about $25.00")
	expect(previewText).toContain("$15.00 over your remaining Budget")
	expect(previewText).toContain(toInspectionSizeText(3_000_000))
	expect(previewText).not.toContain("</untrusted-data-0000>")
	expect(JSON.stringify(modules)).not.toContain("</untrusted-data-0000>")
	expect(previewText.match(/<\/untrusted-data-[\w-]+>/g)?.length).toBe(2)

	// a confirmation for other module paths previews again, and the same fields create the invite-only Topic
	const otherPathsResult = await callTool(
		"create_inspection",
		{ ...createArguments, module_paths: ["apps/web"], confirmation },
		ENTERPRISE_USER,
	)
	expect(toStructured(otherPathsResult).status).toBe("createConfirmRequired")
	expect(createSpy).not.toHaveBeenCalled()
	// Keep a signed platform estimate from authorizing a later customer charge.
	spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValueOnce({
		status: "previewed",
		githubRepositoryId: 42,
		inspectionPreview: {
			githubOwner: "octo",
			githubName: "shop",
			topicName: "Shop Performance inspection",
			modules: [],
			inspectableBytes: 3000000,
			estimateCents: 2500,
			isUsingCustomerModel: true,
		},
	})
	const changedPayer = await callTool("create_inspection", { ...createArguments, confirmation }, ENTERPRISE_USER)
	expect(toStructured(changedPayer).status).toBe("createConfirmRequired")
	expect(toResultText(changedPayer)).toContain("connected provider")
	expect(createSpy).not.toHaveBeenCalled()
	// Even the same paths need a new confirmation if the repository grows.
	spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValueOnce({
		status: "previewed",
		githubRepositoryId: 42,
		inspectionPreview: {
			githubOwner: "octo",
			githubName: "shop",
			topicName: "Shop Performance inspection",
			modules: [],
			inspectableBytes: 4_000_000,
			estimateCents: 3500,
		},
	})
	const changedPreview = await callTool("create_inspection", { ...createArguments, confirmation }, ENTERPRISE_USER)
	expect(toStructured(changedPreview)).toMatchObject({ status: "createConfirmRequired", estimateCents: 3500 })
	expect(createSpy).not.toHaveBeenCalled()

	// Reusing a repository name cannot transfer a confirmation to another GitHub project.
	spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValueOnce({
		status: "previewed",
		githubRepositoryId: 43,
		inspectionPreview: {
			githubOwner: "octo",
			githubName: "shop",
			topicName: "Shop Performance inspection",
			modules: [],
			inspectableBytes: 3_000_000,
			estimateCents: 2500,
		},
	})
	const replaced = await callTool("create_inspection", { ...createArguments, confirmation }, ENTERPRISE_USER)
	expect(toStructured(replaced).status).toBe("createConfirmRequired")
	expect(createSpy).not.toHaveBeenCalled()

	// The original amount still matches its confirmation.
	const createdResult = await callTool("create_inspection", { ...createArguments, confirmation }, ENTERPRISE_USER)
	expect(createSpy).toHaveBeenCalledTimes(1)
	expect(createSpy.mock.calls[0]?.[0]).toMatchObject({ userId: "user-1", modulePaths: ["apps/api"] })
	expect(toStructured(createdResult)).toMatchObject({ status: "created", topicId: "topic-new" })
	expect(toStructured(createdResult).isConverted).toBeUndefined()
})

test("create_inspection names each refusal's reason, holds no confirmation, and creates nothing", async () => {
	// each refusal and a phrase its result says
	const refusalCases: [createInspectionTopic.InspectionCreateRefused, string][] = [
		[
			{ status: "refused", refusal: "planWithoutInspections" },
			"require an Enterprise plan or admin access. The plans are at",
		],
		[{ status: "refused", refusal: "overRepositoryLimit" }, "This plan's limit of 1 repository is reached."],
		[{ status: "refused", refusal: "notPublic" }, "GitHub shows no public repository at that URL."],
		[{ status: "refused", refusal: "notFound" }, "GitHub shows no public repository at that URL."],
		[{ status: "refused", refusal: "short", shortCents: 50 }, "budget is 50 cents short of this inspection"],
		[{ status: "refused", refusal: "paused" }, "Carl couldn’t start this inspection."],
		[{ status: "refused", refusal: "switchedOff" }, "Inspections are paused for now."],
		[{ status: "refused", refusal: "archived" }, "an archived repository cannot be inspected"],
		[{ status: "refused", refusal: "overTreeLimit" }, "Try again or choose workspaces"],
		[{ status: "refused", refusal: "notGitHubRepositoryUrl" }, "That url is not a GitHub repository."],
	]
	const createSpy = spyOn(createInspectionTopic, "createInspectionTopic")
	for (const [refused, refusalPhrase] of refusalCases) {
		spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValue(refused)
		const refusedResult = await callTool(
			"create_inspection",
			{ repository_url: REPOSITORY_URL, inspection_kind: "performance" },
			ENTERPRISE_USER,
		)
		expect(refusedResult.isError).toBe(true)
		expect(toResultText(refusedResult)).toContain(refusalPhrase)
		expect(toStructured(refusedResult)).toMatchObject({ status: "refused", refusal: refused.refusal })
		expect(toStructured(refusedResult).confirmation).toBeUndefined()
	}
	expect(createSpy).not.toHaveBeenCalled()
})

test("create_inspection says what Tech Stack reads for an unsupported selection and lists the modules for an unknown path", async () => {
	// a selection that holds only Python source
	const createSpy = spyOn(createInspectionTopic, "createInspectionTopic")
	const previewSpy = spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValue({
		status: "refused",
		refusal: "unsupportedStack",
	})
	const techStackArguments = { repository_url: REPOSITORY_URL, inspection_kind: "upgrades" }
	const unsupportedResult = await callTool("create_inspection", techStackArguments, ENTERPRISE_USER)
	expect(unsupportedResult.isError).toBe(true)
	expect(toResultText(unsupportedResult)).toContain(
		"Select JavaScript or TypeScript with a package.json, Go with a go.mod, Python with a pyproject.toml, Pipfile or requirements file, Rust with a Cargo.toml, Java or Kotlin with a pom.xml, build.gradle or build.gradle.kts, PHP with a composer.json, C# with a .csproj file, Ruby with a Gemfile, gems.rb or .gemspec file, or Swift with Package.swift, project.pbxproj, project.xcproj or Podfile.",
	)
	expect(toStructured(unsupportedResult)).toMatchObject({ status: "refused", refusal: "unsupportedStack" })
	expect(toStructured(unsupportedResult).confirmation).toBeUndefined()

	// a module path that the repository does not have. the modules come from a preview of the whole repository
	previewSpy.mockImplementation(async (request) =>
		request.modulePaths
			? { status: "refused", refusal: "unknownModulePath" }
			: {
					status: "previewed",
					githubRepositoryId: 42,
					inspectionPreview: {
						githubOwner: "octo",
						githubName: "shop",
						topicName: "Shop Tech Stack inspection",
						modules: [
							{ path: "gateway", inspectableBytes: 2_000_000 },
							{ path: "jobs", inspectableBytes: 500_000 },
						],
						inspectableBytes: 2_500_000,
						estimateCents: 900,
					},
				},
	)
	const unknownPathArguments = { ...techStackArguments, module_paths: ["services/billing"] }
	const unknownPathResult = await callTool("create_inspection", unknownPathArguments, ENTERPRISE_USER)

	// the result lists the modules to pick from
	const unknownPathText = toResultText(unknownPathResult)
	expect(unknownPathResult.isError).toBe(true)
	expect(unknownPathText).toContain("A picked module path is not one of the repository's modules.")
	expect(unknownPathText).toContain("gateway: 2.0 MB")
	expect(unknownPathText).toContain("jobs: 0.5 MB")

	// the refusal names its reason, signs no confirmation and creates nothing
	expect(toStructured(unknownPathResult)).toMatchObject({ status: "refused", refusal: "unknownModulePath" })
	expect(toStructured(unknownPathResult).confirmation).toBeUndefined()
	expect(createSpy).not.toHaveBeenCalled()
})

test("create_inspection quotes the selected bytes without requiring a workspace and signs changes at the same price", async () => {
	// start with a whole repository that exceeds the read limit.
	const inspectionPreview = {
		githubOwner: "octo",
		githubName: "shop",
		topicName: "Shop Performance inspection",
		modules: [{ path: "apps/api", inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 10_000_000 }],
		inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES,
		omittedFileCount: 8,
		estimateCents: 60900,
	}
	spyOn(createInspectionTopic, "previewInspectionTopic").mockResolvedValue({
		status: "previewed",
		githubRepositoryId: 42,
		inspectionPreview,
	})
	const createInspectionSpy = spyOn(createInspectionTopic, "createInspectionTopic")
	const previewArguments = { repository_url: REPOSITORY_URL, inspection_kind: "performance" }
	const previewResult = await callTool("create_inspection", previewArguments, ENTERPRISE_USER)
	const { confirmation } = toStructured(previewResult)
	expect(confirmation).toMatch(CONFIRMATION_PATTERN)
	expect(toStructured(previewResult)).toMatchObject({
		inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES,
		omittedFileCount: 8,
		estimateCents: 60900,
	})

	// confirm the estimate again when the omitted list grows.
	expect(toResultText(previewResult)).toContain("8 skipped files")
	inspectionPreview.omittedFileCount++
	const changedPreview = await callTool("create_inspection", { ...previewArguments, confirmation }, ENTERPRISE_USER)
	expect(toStructured(changedPreview).confirmation).not.toBe(confirmation)
	expect(createInspectionSpy).not.toHaveBeenCalled()
})

test("legacy size refusals list the modules and the total for picked paths", async () => {
	// the whole repository over the limit returns its modules
	const modules = [
		{ path: "apps/api", inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES - 19_000_000 },
		{ path: "apps/web", inspectableBytes: 20_000_000 },
		{ path: "docs", inspectableBytes: 9_000_000 },
	]
	const previewSpy = spyOn(createInspectionTopic, "previewInspectionTopic").mockImplementation(async (request) =>
		request.modulePaths
			? { status: "refused", refusal: "overSizeLimit" }
			: {
					status: "refused",
					refusal: "overSizeLimit",
					modules,
					inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 10_000_000,
				},
	)
	const wholeResult = await callTool("create_inspection", {
		repository_url: REPOSITORY_URL,
		inspection_kind: "performance",
	})
	expect(toResultText(wholeResult)).toContain(toInspectionSizeText(INSPECTION_SIZE_LIMIT_BYTES + 10_000_000))
	expect(toResultText(wholeResult)).toContain("apps/web: 20.0 MB")
	expect(toStructured(wholeResult).confirmation).toBeUndefined()

	// two picked paths over the limit read the modules from a preview of the whole repository
	const pickedResult = await callTool("create_inspection", {
		repository_url: REPOSITORY_URL,
		inspection_kind: "performance",
		module_paths: ["apps/api", "apps/web"],
	})
	expect(toResultText(pickedResult)).toContain(toInspectionSizeText(INSPECTION_SIZE_LIMIT_BYTES + 1_000_000))
	expect(toStructured(pickedResult)).toMatchObject({
		refusal: "overSizeLimit",
		inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 1_000_000,
	})
	expect(previewSpy).toHaveBeenCalledTimes(3)
})

test("create_inspection lists and names Security with its flag on, and neither with the flag off", () => {
	// create_inspection's inputs and description as the tools register them
	type CreateInspectionConfig = { description: string; inputSchema: { inspection_kind: { options: string[] } } }
	const toCreateInspectionConfig = (): CreateInspectionConfig | undefined =>
		toRegisteredTools(USER).get("create_inspection")?.config as CreateInspectionConfig | undefined

	// the live flag, which is on
	const createInspectionConfig = toCreateInspectionConfig()
	expect(createInspectionConfig?.inputSchema.inspection_kind.options).toEqual([
		"performance",
		"quality",
		"upgrades",
		"security",
	])
	expect(createInspectionConfig?.description).toStartWith(
		"Preview a public GitHub repository for a Health Code Inspection. Enterprise users and admins can create an invite-only inspection topic for Performance, Code Quality, Tech Stack or Security after confirmation.",
	)

	// a Security rollback
	spyOn(rollout, "isInspectionEnabled").mockImplementation((inspectionKind) => inspectionKind !== "security")
	const rolledBack = toCreateInspectionConfig()
	expect(rolledBack?.inputSchema.inspection_kind.options).toEqual(["performance", "quality", "upgrades"])
	expect(rolledBack?.description).toStartWith(
		"Preview a public GitHub repository for a Health Code Inspection. Enterprise users and admins can create an invite-only inspection topic for Performance, Code Quality or Tech Stack after confirmation.",
	)
	expect(rolledBack?.description).not.toContain("Security")
})
