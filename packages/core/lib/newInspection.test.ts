import { describe, expect, test } from "bun:test"
import { type InspectionPreviewResponse, toInspectionConversionText } from "@carlnotes/contracts/inspections"
import {
	canCreateInspection,
	canCreatePaidInspection,
	canSessionCreateInspection,
	DEFAULT_NEW_INSPECTION_SETTINGS,
	EMPTY_NEW_INSPECTION,
	INSPECTION_KIND_OPTIONS,
	toInspectionCreatePayload,
	toInspectionEstimateLabel,
	toInspectionPreviewPayload,
	toInspectionRefusalLine,
	toModuleLabel,
	toNewInspectionTopicName,
	toPickerModules,
	toPickerTotal,
	withInspectionPreviewResult,
	withRepositoryUrl,
	withToggledModule,
} from "./newInspection"
import { NEW_INSPECTION_STORY_REQUESTS, NEW_INSPECTION_STORY_STATES } from "./newInspectionStories"

// a repository of two modules, 18.0 MB in all
const MODULES = [
	{ path: "apps/api", inspectableBytes: 12_400_000 },
	{ path: "packages/db", inspectableBytes: 5_600_000 },
]
const PREVIEW: InspectionPreviewResponse = {
	githubOwner: "acme",
	githubName: "shop",
	topicName: "Shop Performance",
	modules: MODULES,
	inspectableBytes: 18_000_000,
	estimateCents: 2430,
}
const PREVIEWED_STATE = withInspectionPreviewResult(withRepositoryUrl(" https://github.com/acme/shop "), PREVIEW)

test("a private repository accepts an owner’s title but never publishes the inspection", () => {
	// The preview can discover a private repository after selection.
	const state = withInspectionPreviewResult(PREVIEWED_STATE, {
		...PREVIEW,
		isPrivateRepository: true,
		topicName: "Shop Performance",
	})
	expect(toNewInspectionTopicName(state, DEFAULT_NEW_INSPECTION_SETTINGS)).toBe("Shop Performance")

	// The owner may choose the prefix and the request still stays private.
	const settings = { ...DEFAULT_NEW_INSPECTION_SETTINGS, name: "Private store review", visibility: "public" as const }
	expect(toNewInspectionTopicName(state, settings)).toBe("Private store review")
	expect(toInspectionCreatePayload({ state, settings, initialTeam: undefined })).toMatchObject({
		name: "Private store review",
		visibility: "private",
	})
})

describe("refusal lines", () => {
	test("each refusal shows its line, and a short budget names the cents short", () => {
		expect(toInspectionRefusalLine({ refusal: "paused" })).toBe(
			"Carl couldn’t start this inspection. Check the topic and try again.",
		)
		expect(toInspectionRefusalLine({ refusal: "overRepositoryLimit" })).toBe(
			"You already inspect as many repositories as your plan allows.",
		)
		expect(toInspectionRefusalLine({ refusal: "overSizeLimit" })).toBe("Pick workspaces that fit within 40.0 MB.")
		expect(toInspectionRefusalLine({ refusal: "short", shortCents: 1250 })).toBe(
			"This month's budget is short by $12.50 for this inspection.",
		)
		expect(toInspectionRefusalLine({ refusal: "unknown" })).toBe("Carl couldn't start that inspection. Try again.")
	})
})

describe("the estimate and the picker", () => {
	test("the estimate's label reads Minimum at the minimum estimate and About above it", () => {
		expect(toInspectionEstimateLabel(500)).toBe("Minimum")
		expect(toInspectionEstimateLabel(501)).toBe("About")
	})

	test("a module's label is its path, and the root module reads Everything else", () => {
		expect(toModuleLabel("apps/api")).toBe("apps/api")
		expect(toModuleLabel(".")).toBe("Everything else")
	})

	test("the total is the whole repository until a module is picked, then the picked modules' sum", () => {
		expect(toPickerTotal(PREVIEWED_STATE)).toEqual({
			totalText: "18.0 MB of 40.0 MB",
			isOverLimit: false,
			inspectableBytes: 18_000_000,
		})
		const pickedState = withToggledModule(PREVIEWED_STATE, "apps/api")
		expect(pickedState.modulePaths).toEqual(["apps/api"])
		expect(toPickerTotal(pickedState).totalText).toBe("12.4 MB of 40.0 MB")

		// a second pick keeps the modules' order, and a second toggle unpicks
		const bothPickedState = withToggledModule(withToggledModule(PREVIEWED_STATE, "packages/db"), "apps/api")
		expect(bothPickedState.modulePaths).toEqual(["apps/api", "packages/db"])
		expect(withToggledModule(pickedState, "apps/api").modulePaths).toEqual([])
	})

	test("a refusal for the size limit lists its modules, and the create waits for a pick", () => {
		const refusedState = withInspectionPreviewResult(withRepositoryUrl("https://github.com/acme/huge"), {
			refusal: "overSizeLimit",
			modules: MODULES,
			inspectableBytes: 52_000_000,
		})
		expect(toPickerModules(refusedState)).toEqual(MODULES)
		expect(toPickerTotal(refusedState)).toEqual({
			totalText: "52.0 MB of 40.0 MB",
			isOverLimit: true,
			inspectableBytes: 52_000_000,
		})
		expect(canCreateInspection(refusedState)).toBe(false)
	})
})

describe("the create", () => {
	test("only a preview with no refusal after it may be created", () => {
		expect(canCreateInspection(EMPTY_NEW_INSPECTION)).toBe(false)
		expect(canCreateInspection(PREVIEWED_STATE)).toBe(true)
		expect(canCreateInspection(withInspectionPreviewResult(PREVIEWED_STATE, { refusal: "paused" }))).toBe(false)
	})

	test("a new url drops the preview, the refusal, and the picks", () => {
		const changedState = withRepositoryUrl("https://github.com/acme/other")
		expect(changedState).toEqual({ ...EMPTY_NEW_INSPECTION, repositoryUrl: "https://github.com/acme/other" })
	})

	test("the request sends the trimmed url and Performance, and module paths only if any are picked", () => {
		expect(toInspectionPreviewPayload(PREVIEWED_STATE)).toEqual({
			repositoryUrl: "https://github.com/acme/shop",
			inspectionKind: "performance",
		})
		expect(toInspectionPreviewPayload(withToggledModule(PREVIEWED_STATE, "packages/db"))).toEqual({
			repositoryUrl: "https://github.com/acme/shop",
			inspectionKind: "performance",
			modulePaths: ["packages/db"],
		})
	})

	test("the create sends the Health Code tag by default, and no tag once it is taken off", () => {
		const createPayload = toInspectionCreatePayload({
			state: PREVIEWED_STATE,
			settings: DEFAULT_NEW_INSPECTION_SETTINGS,
			initialTeam: undefined,
		})
		expect(createPayload.tags).toEqual(["Health Code"])
		const untaggedSettings = { ...DEFAULT_NEW_INSPECTION_SETTINGS, tags: [] }
		const untaggedPayload = toInspectionCreatePayload({
			state: PREVIEWED_STATE,
			settings: untaggedSettings,
			initialTeam: undefined,
		})
		expect(untaggedPayload.tags).toEqual([])
	})

	test("signed-in users can open Quality while only eligible users can start paid inspections", () => {
		// The free allowance is available without a paid plan.
		for (const plan of ["free", "plus", "premium", "gold"]) {
			const user = { role: "user", plan }
			expect(canSessionCreateInspection(user)).toBe(true)
			expect(canCreatePaidInspection(user)).toBe(false)
		}

		// Paid access and signed-out access keep their existing rules.
		expect(canCreatePaidInspection({ role: "admin", plan: "free" })).toBe(true)
		expect(canCreatePaidInspection({ role: "user", plan: "enterprise" })).toBe(true)
		expect(canSessionCreateInspection(undefined)).toBe(false)
	})
})

test("a workspace change preserves the free allowance or paid conversion through confirmation", async () => {
	for (const initial of [NEW_INSPECTION_STORY_STATES.qualityPublic, NEW_INSPECTION_STORY_STATES.qualityConversion]) {
		// Repick one workspace using the same request adapter as the web and native stories.
		const changed = withToggledModule(initial, "packages/pricing")
		const request = toInspectionPreviewPayload(changed)
		const preview = await NEW_INSPECTION_STORY_REQUESTS.sendInspectionPreview(request)
		const state = withInspectionPreviewResult(changed, preview)
		const create = toInspectionCreatePayload({
			state,
			settings: DEFAULT_NEW_INSPECTION_SETTINGS,
			initialTeam: undefined,
		})

		// A conversion keeps its weekday and time and adopts the plan’s frequency. A free Topic stays monthly.
		expect(request.modulePaths).toEqual(["apps/checkout-api"])
		expect(create.inspectionKind).toBe("quality")
		expect(create.usesFreePublicInspectionAllowance).toBe(initial.usesFreePublicInspectionAllowance)
		expect(state.inspectionPreview?.usesFreePublicInspectionAllowance).toBe(initial.usesFreePublicInspectionAllowance)
		expect(state.inspectionPreview?.frequency).toBe(initial.usesFreePublicInspectionAllowance ? "monthly" : "weekly")
		expect(create.conversionTopicId).toBe(initial.usesFreePublicInspectionAllowance ? undefined : "existing-topic")
	}
})

test("clearing a draft title blocks new Topics and still permits conversion of an existing one", () => {
	const settings = { ...DEFAULT_NEW_INSPECTION_SETTINGS, name: "  " }
	expect(canCreateInspection(NEW_INSPECTION_STORY_STATES.qualityPublic, settings)).toBe(false)
	expect(canCreateInspection(NEW_INSPECTION_STORY_STATES.qualityConversion, settings)).toBe(true)
})

test("paid conversion describes the preview frequency without guessing a missing one", () => {
	expect(toInspectionConversionText("monthly")).toContain("monthly paid inspections")
	expect(toInspectionConversionText("weekly")).toContain("weekly paid inspections")
	expect(toInspectionConversionText()).toContain("to paid inspections and start one now")
})

test("pause messages explain only confirmed limits and keep the free manual start distinct", async () => {
	const { toInspectionStartRefusalLine } = await import("./inspectionRepositoryActions")
	expect(toInspectionRefusalLine({ refusal: "paused", pauseReason: "daily" })).toContain("Try again tomorrow.")
	expect(toInspectionRefusalLine({ refusal: "paused", pauseReason: "monthly" })).toContain("until the 1st")
	expect(
		toInspectionStartRefusalLine({ refusal: "planWithoutInspections", usesFreePublicInspectionAllowance: true }),
	).toContain("Carl checks this repository monthly.")
	expect(toInspectionStartRefusalLine({ refusal: "planWithoutInspections" })).toBe(
		"Paid inspections require an Enterprise plan.",
	)
})

test("the picker names both implemented kinds and marks only future ones as coming soon", () => {
	expect(INSPECTION_KIND_OPTIONS.map(({ label }) => label)).toEqual([
		"Performance",
		"Quality",
		"Security (soon)",
		"Tech Stack (soon)",
	])
	expect(INSPECTION_KIND_OPTIONS.filter(({ isDisabled }) => !isDisabled).map(({ value }) => value)).toEqual([
		"performance",
		"quality",
	])
})
