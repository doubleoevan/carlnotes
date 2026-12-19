import { describe, expect, test } from "bun:test"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	type InspectionPreviewResponse,
	toInspectionSizeText,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import {
	canChooseInspectionModel,
	toInspectionModelField,
	toInspectionModelOptions,
	withInspectionModel,
} from "./inspectionModelOptions"
import {
	canCreateInspection,
	DEFAULT_NEW_INSPECTION_SETTINGS,
	EMPTY_NEW_INSPECTION,
	INSPECTION_KIND_OPTIONS,
	isCustomerSecurityRefusal,
	toCustomerModelLine,
	toInspectionCreatePayload,
	toInspectionEstimateLabel,
	toInspectionKindOptions,
	toInspectionPreviewPayload,
	toInspectionRefusalLine,
	toInspectionShareRestriction,
	toInspectionVisibilityMessage,
	toModuleLabel,
	toNewInspectionTopicName,
	toPickableInspectionKindOptions,
	withInspectionKind,
	withInspectionPreviewResult,
	withRepositoryUrl,
	withSecurityModelUnavailable,
} from "./newInspection"
import { toPickerModules, toPickerTotal, withToggledModule } from "./newInspectionModules"
import { NEW_INSPECTION_STORY_STATES } from "./newInspectionStories"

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

test.each(["performance", "quality", "upgrades"] as const)(
	"%s starts on Fable and keeps an explicit Opus or Fable choice",
	(inspectionKind) => {
		// Verify both clients' first render and their retained selection after repricing.
		const dialogState = { ...PREVIEWED_STATE, inspectionKind, inspectionModel: undefined }
		expect(toInspectionModelField(dialogState).value).toBe("anthropicPremium")
		// Keep saved choices enabled when repricing.
		for (const inspectionModelChoice of ["anthropicStandard", "anthropicPremium"] as const) {
			const selected = withInspectionModel(dialogState, inspectionModelChoice)
			const inspectionModelField = toInspectionModelField(selected)
			expect(inspectionModelField.value).toBe(inspectionModelChoice)
			expect(
				inspectionModelField.options.find(
					(inspectionModelOption) => inspectionModelOption.value === inspectionModelChoice,
				)?.isDisabled,
			).toBe(false)
			expect(toInspectionPreviewPayload(selected)?.inspectionModel).toBe(inspectionModelChoice)
		}
	},
)

test("a server whose default is Claude Opus starts the picker on Opus and estimates a Fable pick as the server does", () => {
	// a preview of 3.0 MB that the server estimated on its default, Claude Opus
	const opusPreview = {
		...PREVIEW,
		inspectableBytes: 3_000_000,
		estimateCents: 1033,
		defaultInspectionModel: "anthropicStandard",
	} as const
	const opusState = withInspectionPreviewResult(PREVIEWED_STATE, opusPreview)
	expect(toInspectionModelField(opusState).value).toBe("anthropicStandard")

	// a pick of Claude Fable reads on Fable at the server's estimate, with Opus still writing the script
	const fableState = withInspectionModel(opusState, "anthropicPremium")
	expect(fableState.inspectionPreview?.estimateCents).toBe(1606)
	expect(toInspectionPreviewPayload(fableState)?.inspectionModel).toBe("anthropicPremium")

	// a first short refusal names the default that the picker shows
	const shortRefusal = { refusal: "short", shortCents: 10, defaultInspectionModel: "anthropicStandard" } as const
	const shortRefusalState = withInspectionPreviewResult(EMPTY_NEW_INSPECTION, shortRefusal)
	expect(toInspectionModelField(shortRefusalState).value).toBe("anthropicStandard")
})

test("the AI model reprices a measured selection and sends that price on Start", () => {
	// the same measured snapshot and title survive each switch
	const preview = { ...PREVIEW, commitSha: "abc1234" }
	const initial = withInspectionPreviewResult(PREVIEWED_STATE, preview)
	const options = toInspectionModelOptions("performance")
	expect(options.map(({ label }) => label)).toEqual([
		"Claude Fable 5.2",
		"Claude Opus 5.5",
		"GPT-6.2 Astra",
		"GPT-6.2 Sol",
	])
	for (const [index, { value, isDisabled }] of options.entries()) {
		const state = withInspectionModel(initial, value)
		// the OpenAI models price the 16,912,000 bytes past 272K prompt tokens at their long-context ratios
		const expectedEstimateCents = [6951, 3926, 12482, 3796][index]
		expect(isDisabled).toBe(false)
		expect(state.inspectionPreview?.estimateCents).toBe(expectedEstimateCents)
		expect(
			toInspectionCreatePayload({ state, settings: DEFAULT_NEW_INSPECTION_SETTINGS, initialTeam: undefined }),
		).toMatchObject({
			inspectionModel: value,
			expectedEstimateCents,
			expectedCommitSha: "abc1234",
			expectedInspectionPayer: "platform",
		})
	}
})

test("Security previews and creates security on Claude Opus and never public, and switching back restores both", () => {
	// a draft on another model, switched to Security, which shows Opus and its restriction
	const draft = withInspectionModel(NEW_INSPECTION_STORY_STATES.modulesPicked, "openaiStandard")
	const security = withInspectionKind(draft, "security")
	expect(security.inspectionPreview?.topicName).toBe("Bean Market Security inspection")
	expect(toInspectionModelField(security)).toMatchObject({
		value: "anthropicStandard",
		description: "Security models are restricted.",
	})
	expect(toInspectionVisibilityMessage(true, true)).toBe("Security inspections can't be public.")

	// the preview and the create name security and Opus, and a public choice is sent private
	expect(canCreateInspection(security)).toBe(true)
	expect(toInspectionPreviewPayload(security)).toMatchObject({
		inspectionKind: "security",
		inspectionModel: "anthropicStandard",
	})
	const publicSettings = { ...DEFAULT_NEW_INSPECTION_SETTINGS, visibility: "public" as const }
	expect(
		toInspectionCreatePayload({ state: security, settings: publicSettings, initialTeam: undefined }),
	).toMatchObject({
		inspectionKind: "security",
		inspectionModel: "anthropicStandard",
		visibility: "private",
	})
	expect(
		toInspectionCreatePayload({ state: security, settings: DEFAULT_NEW_INSPECTION_SETTINGS, initialTeam: undefined })
			.visibility,
	).toBe("invite")

	// both restrictions clear when the owner switches back, and the earlier model returns
	const performance = withInspectionKind(security, "performance")
	expect(toInspectionModelField(performance)).toMatchObject({ value: "openaiStandard", description: undefined })
	expect(toInspectionPreviewPayload(performance)).toMatchObject({ inspectionModel: "openaiStandard" })
	expect(
		toInspectionCreatePayload({ state: performance, settings: publicSettings, initialTeam: undefined }).visibility,
	).toBe("public")
	expect(toInspectionVisibilityMessage()).toBe("Only public repos can have public inspections.")
})

test("Security disables the unavailable models without changing their names", () => {
	const options = toInspectionModelOptions("security")
	expect(options.filter(({ isDisabled }) => !isDisabled).map(({ value }) => value)).toEqual(["anthropicStandard"])
	expect(options.map((inspectionModelOption) => inspectionModelOption.label)).toEqual(
		toInspectionModelOptions("performance").map((inspectionModelOption) => inspectionModelOption.label),
	)
})

test("an own-key Security preview names the account's Opus model and offers no model choice", () => {
	const { inspectionPreview } = NEW_INSPECTION_STORY_STATES.securityCustomerModel
	expect(canChooseInspectionModel(NEW_INSPECTION_STORY_STATES.securityCustomerModel)).toBe(false)
	expect(toCustomerModelLine(inspectionPreview?.customerModelId ?? "")).toBe(
		"Carl reads with anthropic.claude-opus-5-5-v1:0 on your account.",
	)
})

test("an own key without Claude Opus turns Security off under its own name and picks Performance in its place", () => {
	// only an own key's refusal of Security counts, never the platform's refusal or another kind's result
	const securityState = { ...PREVIEWED_STATE, inspectionKind: "security" as const, modulePaths: ["apps/api"] }
	const customerRefusal = { refusal: "securityModelUnavailable", isUsingCustomerModel: true } as const
	expect(isCustomerSecurityRefusal(securityState, customerRefusal)).toBe(true)
	expect(isCustomerSecurityRefusal(securityState, { refusal: "securityModelUnavailable" })).toBe(false)
	expect(isCustomerSecurityRefusal(securityState, { ...PREVIEW, isUsingCustomerModel: true })).toBe(false)
	expect(isCustomerSecurityRefusal(PREVIEWED_STATE, customerRefusal)).toBe(false)

	// Performance in Security's place, with the url and the picks kept and the refusal cleared
	const performanceState = withSecurityModelUnavailable({ ...securityState, refusal: customerRefusal })
	expect(performanceState).toMatchObject({
		inspectionKind: "performance",
		isSecurityModelUnavailable: true,
		refusal: null,
		repositoryUrl: PREVIEWED_STATE.repositoryUrl,
		modulePaths: ["apps/api"],
	})

	// Security listed under its own name but off, and every other kind as the picker lists it
	const pickerOptions = toInspectionKindOptions(true)
	const pickableOptions = toPickableInspectionKindOptions(pickerOptions, performanceState)
	expect(pickableOptions.find(({ value }) => value === "security")).toEqual({
		value: "security",
		label: "Security",
		isDisabled: true,
	})
	expect(pickableOptions.filter(({ value }) => value !== "security")).toEqual(
		pickerOptions.filter(({ value }) => value !== "security"),
	)
	expect(toPickableInspectionKindOptions(pickerOptions, securityState)).toEqual(pickerOptions)

	// a new url keeps the kind picked and Security off
	expect(withRepositoryUrl("https://github.com/acme/other", performanceState)).toEqual({
		...EMPTY_NEW_INSPECTION,
		repositoryUrl: "https://github.com/acme/other",
		inspectionKind: "performance",
		isSecurityModelUnavailable: true,
	})
})

test("only platform owners can switch models after a budget refusal", () => {
	// A short budget can be the first response to the dialog.
	const shortRefusal = { refusal: "short", shortCents: 10 } as const
	expect(
		canChooseInspectionModel(
			withInspectionPreviewResult(EMPTY_NEW_INSPECTION, { ...shortRefusal, isUsingCustomerModel: true }),
		),
	).toBe(false)
	expect(
		canChooseInspectionModel(withInspectionPreviewResult(PREVIEWED_STATE, { ...PREVIEW, isUsingCustomerModel: true })),
	).toBe(false)
	expect(canChooseInspectionModel(withInspectionPreviewResult(EMPTY_NEW_INSPECTION, shortRefusal))).toBe(true)
})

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
		expect(toInspectionRefusalLine({ refusal: "overSizeLimit" })).toBe(
			`Carl reads up to ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)}. You can choose workspaces.`,
		)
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
			totalText: toInspectionSizeText(18_000_000),
			isOverLimit: false,
			inspectableBytes: 18_000_000,
		})
		const pickedState = withToggledModule(PREVIEWED_STATE, "apps/api")
		expect(pickedState.modulePaths).toEqual(["apps/api"])
		expect(toPickerTotal(pickedState).totalText).toBe(toInspectionSizeText(12_400_000))

		// a second pick keeps the modules' order, and a second toggle unpicks
		const bothPickedState = withToggledModule(withToggledModule(PREVIEWED_STATE, "packages/db"), "apps/api")
		expect(bothPickedState.modulePaths).toEqual(["apps/api", "packages/db"])
		expect(withToggledModule(pickedState, "apps/api").modulePaths).toEqual([])
	})

	test("a refusal for the size limit lists its modules, and the create waits for a pick", () => {
		const refusedState = withInspectionPreviewResult(withRepositoryUrl("https://github.com/acme/huge"), {
			refusal: "overSizeLimit",
			modules: MODULES,
			inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 2_000_000,
		})
		expect(toPickerModules(refusedState)).toEqual(MODULES)
		expect(toPickerTotal(refusedState)).toEqual({
			totalText: toInspectionSizeText(INSPECTION_SIZE_LIMIT_BYTES + 2_000_000),
			isOverLimit: true,
			inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 2_000_000,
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

test("the picker offers Security with its flag on and shows Security (soon) that can't be picked with it off", () => {
	// the live flag, which is on
	expect(INSPECTION_KIND_OPTIONS).toEqual(toInspectionKindOptions(true))
	expect(INSPECTION_KIND_OPTIONS.map(({ label }) => label)).toEqual([
		"Performance",
		"Code Quality",
		"Security",
		"Tech Stack",
	])
	expect(INSPECTION_KIND_OPTIONS.filter(({ isDisabled }) => !isDisabled).map(({ value }) => value)).toEqual([
		"performance",
		"quality",
		"security",
		"upgrades",
	])

	// the flag off
	expect(toInspectionKindOptions(false).map(({ label }) => label)).toEqual([
		"Performance",
		"Code Quality",
		"Security (soon)",
		"Tech Stack",
	])
	expect(toInspectionKindOptions(false).find(({ value }) => value === "security")?.isDisabled).toBe(true)

	// the flag on
	expect(toInspectionKindOptions(true).find(({ value }) => value === "security")).toEqual({
		value: "security",
		label: "Security",
		isDisabled: false,
	})
})

test("Tech Stack previews preserve the selected type and identify unsupported workspaces", () => {
	const state = { ...EMPTY_NEW_INSPECTION, inspectionKind: "upgrades" as const }
	expect(toInspectionPreviewPayload(state)).toEqual({ repositoryUrl: "", inspectionKind: "upgrades" })
	expect(toInspectionRefusalLine({ refusal: "unsupportedStack" })).toContain(
		"a package.json or go.mod no larger than 200 KB",
	)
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

	// A supported type's preview allows the create again with the same workspaces.
	const recovered = withInspectionPreviewResult(withInspectionKind(refused, "performance"), PREVIEW)
	expect(canCreateInspection(recovered)).toBe(true)
	expect(recovered.modulePaths).toEqual(["apps/api"])
})

test("share sheets explain private inspection restrictions on either client", () => {
	expect(toInspectionShareRestriction(undefined)).toBeUndefined()
	expect(toInspectionShareRestriction({ isPrivateRepository: false })).toBeUndefined()
	expect(toInspectionShareRestriction({ isPrivateRepository: true })).toBe(
		"Private repos can’t have public inspections.",
	)
	expect(toInspectionShareRestriction({ isPrivateRepository: true, isVisibilityLocked: true })).toBe(
		"This inspection stays private.",
	)
})
