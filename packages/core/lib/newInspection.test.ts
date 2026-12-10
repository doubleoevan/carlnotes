import { describe, expect, test } from "bun:test"
import type { InspectionPreviewResponse } from "@carlnotes/contracts/inspections"
import {
	canCreateInspection,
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
	withInspectionKind,
	withInspectionPreviewResult,
	withRepositoryUrl,
	withToggledModule,
} from "./newInspection"

// a repository of two modules, 18.0 MB in all
const MODULES = [
	{ path: "apps/api", inspectableBytes: 12_400_000 },
	{ path: "packages/db", inspectableBytes: 5_600_000 },
]
const PREVIEW: InspectionPreviewResponse = {
	githubOwner: "acme",
	githubName: "shop",
	topicName: "Shop Performance inspection",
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
		topicName: "Shop Performance inspection",
	})
	expect(toNewInspectionTopicName(state, DEFAULT_NEW_INSPECTION_SETTINGS)).toBe("Shop Performance inspection")

	// The owner may choose the prefix and the request still stays private.
	const settings = { ...DEFAULT_NEW_INSPECTION_SETTINGS, name: "Private store review", visibility: "public" as const }
	expect(toNewInspectionTopicName(state, settings)).toBe("Private store review")
	expect(toInspectionCreatePayload({ state, settings, initialTeam: undefined })).toMatchObject({
		name: "Private store review",
		visibility: "private",
	})

	// Invite uses the normal sharing fields after creation.
	expect(
		toInspectionCreatePayload({
			state,
			settings: { ...settings, visibility: "invite" },
			initialTeam: undefined,
		}).visibility,
	).toBe("invite")
})

describe("refusal lines", () => {
	test("each refusal shows its line, and a short budget names the cents short", () => {
		expect(toInspectionRefusalLine({ refusal: "paused" })).toBe(
			"Carl couldn’t start this inspection. Check the topic and try again.",
		)
		expect(toInspectionRefusalLine({ refusal: "overRepositoryLimit" })).toBe(
			"You already inspect as many repositories as your plan allows.",
		)
		expect(toInspectionRefusalLine({ refusal: "overSizeLimit" })).toBe("Pick workspaces that fit within 50.0 MB.")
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
			totalText: "18.0 MB of 50.0 MB",
			isOverLimit: false,
			inspectableBytes: 18_000_000,
		})
		const pickedState = withToggledModule(PREVIEWED_STATE, "apps/api")
		expect(pickedState.modulePaths).toEqual(["apps/api"])
		expect(toPickerTotal(pickedState).totalText).toBe("12.4 MB of 50.0 MB")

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
			totalText: "52.0 MB of 50.0 MB",
			isOverLimit: true,
			inspectableBytes: 52_000_000,
		})
		expect(canCreateInspection(refusedState)).toBe(false)
	})
})

describe("the create", () => {
	test("only a preview that allows weekly can submit the weekly choice", () => {
		// a refreshed preview can narrow the allowed frequencies
		const settings = { ...DEFAULT_NEW_INSPECTION_SETTINGS, scheduledFrequency: "weekly" as const }
		const state = withInspectionPreviewResult(PREVIEWED_STATE, { ...PREVIEW, canScheduleWeekly: true })
		expect(toInspectionCreatePayload({ state, settings, initialTeam: undefined }).scheduledFrequency).toBe("weekly")
		expect(
			toInspectionCreatePayload({ state: PREVIEWED_STATE, settings, initialTeam: undefined }).scheduledFrequency,
		).toBeUndefined()
	})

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
})

test("the picker names the three implemented kinds and marks only future ones as coming soon", () => {
	expect(INSPECTION_KIND_OPTIONS.map(({ label }) => label)).toEqual([
		"Performance",
		"Code Quality",
		"Security (soon)",
		"Tech Stack",
	])
	expect(INSPECTION_KIND_OPTIONS.filter(({ isDisabled }) => !isDisabled).map(({ value }) => value)).toEqual([
		"performance",
		"quality",
		"upgrades",
	])
})

test("Tech Stack previews preserve the selected type and identify unsupported workspaces", () => {
	const state = { ...EMPTY_NEW_INSPECTION, inspectionKind: "upgrades" as const }
	expect(toInspectionPreviewPayload(state)).toEqual({ repositoryUrl: "", inspectionKind: "upgrades" })
	expect(toInspectionRefusalLine({ refusal: "unsupportedStack" })).toContain("200 KB")
	expect(toInspectionRefusalLine({ refusal: "unsupportedStack", unsupportedWorkspaces: ["apps/legacy"] })).toContain(
		"apps/legacy",
	)
})

test("changing inspection type keeps the draft and workspace selection through a failed refresh", () => {
	// A private selection and its repository grant belong to the draft.
	const draft = { ...PREVIEWED_STATE, githubGrantId: "grant", isPrivateRepository: true, modulePaths: ["apps/api"] }
	const quality = withInspectionKind(draft, "quality")
	expect(toNewInspectionTopicName(quality, DEFAULT_NEW_INSPECTION_SETTINGS)).toBe("Shop Code Quality inspection")
	expect(toNewInspectionTopicName(quality, { ...DEFAULT_NEW_INSPECTION_SETTINGS, name: "My own title" })).toBe(
		"My own title",
	)
	expect(toInspectionPreviewPayload(quality)).toEqual({
		repositoryUrl: "https://github.com/acme/shop",
		inspectionKind: "quality",
		githubGrantId: "grant",
		modulePaths: ["apps/api"],
	})

	// An unsupported type leaves the controls in place and blocks stale confirmation.
	const refused = withInspectionPreviewResult(withInspectionKind(quality, "upgrades"), { refusal: "unsupportedStack" })
	expect(refused.inspectionPreview?.topicName).toBe("Shop Tech Stack inspection")
	expect(refused.isPrivateRepository).toBe(true)
	expect(toPickerModules(refused)).toEqual(MODULES)
	expect(canCreateInspection(refused)).toBe(false)
	const recovered = withInspectionPreviewResult(withInspectionKind(refused, "performance"), PREVIEW)
	expect(canCreateInspection(recovered)).toBe(true)
	expect(recovered.modulePaths).toEqual(["apps/api"])
})
