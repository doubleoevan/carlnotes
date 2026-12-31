import { describe, expect, test } from "bun:test"
import { INSPECTION_SIZE_LIMIT_BYTES, toInspectionSizeText, toMegabyteText } from "@carlnotes/contracts/inspections"
import { toInspectionModelField, toInspectionModelOptions, withInspectionModel } from "./inspectionModelOptions"
import { inspectionReadReason } from "./inspectionRepositoryLine"
import {
	canCreateInspection,
	DEFAULT_NEW_INSPECTION_SETTINGS,
	EMPTY_NEW_INSPECTION,
	toInspectionCreatePayload,
	toInspectionEstimateLabel,
	toInspectionPreviewPayload,
	toInspectionRefusalLine,
	toInspectionShareRestriction,
	toModuleLabel,
	toNewInspectionTopicName,
	withInspectionKind,
	withInspectionPreviewResult,
	withRepositoryUrl,
} from "./newInspection"
import { toPickerModules, toPickerTotal, withToggledModule } from "./newInspectionModules"
import { MODULES, PREVIEW, PREVIEWED_STATE } from "./newInspectionTestFixtures"

test.each(["performance", "quality", "upgrades"] as const)(
	"%s starts on Opus and keeps an explicit Opus or Fable choice",
	(inspectionKind) => {
		// Verify both clients' first render and their retained selection after repricing.
		const dialogState = { ...PREVIEWED_STATE, inspectionKind, inspectionModel: undefined }
		expect(toInspectionModelField(dialogState).value).toBe("anthropicStandard")
		expect(toInspectionModelOptions(inspectionKind).map((modelOption) => modelOption.value)).toEqual([
			"anthropicStandard",
			"anthropicPremium",
			"openaiPremium",
			"openaiStandard",
		])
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

test("a legacy preview without a default keeps the Fable choice the server will use", () => {
	// Distinguish a new draft from a response sent before the API named its default.
	expect(toInspectionModelField(EMPTY_NEW_INSPECTION).value).toBe("anthropicStandard")
	const legacyPreview = { ...PREVIEW, defaultInspectionModel: undefined }
	const legacyState = withInspectionPreviewResult(EMPTY_NEW_INSPECTION, legacyPreview)
	expect(toInspectionModelField(legacyState).value).toBe("anthropicPremium")
	expect(toInspectionPreviewPayload(legacyState).inspectionModel).toBeUndefined()
	// Use the latest refusal even when the dialog still holds an older preview.
	const legacyRefusal = withInspectionPreviewResult(PREVIEWED_STATE, { refusal: "short", shortCents: 10 })
	expect(toInspectionModelField(legacyRefusal).value).toBe("anthropicPremium")
})

test("a server whose default is Claude Opus starts the picker on Opus and estimates a Fable pick as the server does", () => {
	// a preview of 3.0 MB that the server estimated on its default, Claude Opus
	const opusPreview = {
		...PREVIEW,
		inspectableBytes: 3_000_000,
		estimateCents: 9081,
		defaultInspectionModel: "anthropicStandard",
	} as const
	const opusState = withInspectionPreviewResult(PREVIEWED_STATE, opusPreview)
	expect(toInspectionModelField(opusState).value).toBe("anthropicStandard")

	// a pick of Claude Fable reads on Fable at the server's estimate, with Opus still writing the script
	const fableState = withInspectionModel(opusState, "anthropicPremium")
	expect(fableState.inspectionPreview?.estimateCents).toBe(15810)
	expect(toInspectionPreviewPayload(fableState)?.inspectionModel).toBe("anthropicPremium")

	// a first short refusal names the default that the picker shows
	const shortRefusal = { refusal: "short", shortCents: 10, defaultInspectionModel: "anthropicStandard" } as const
	const shortRefusalState = withInspectionPreviewResult(EMPTY_NEW_INSPECTION, shortRefusal)
	expect(toInspectionModelField(shortRefusalState).value).toBe("anthropicStandard")
	expect(toPickerTotal(shortRefusalState)).toBeNull()
})

test("the AI model reprices a measured selection and sends that price on Start", () => {
	// the same measured snapshot and title survive each switch
	const inspectionPreview = { ...PREVIEW, commitSha: "abc1234" }
	const initialInspectionState = withInspectionPreviewResult(PREVIEWED_STATE, inspectionPreview)
	const inspectionModelOptions = toInspectionModelOptions("performance")
	expect(inspectionModelOptions.map((modelOption) => modelOption.label)).toEqual([
		"Claude Opus 5.6",
		"Claude Fable 5.2",
		"GPT-6.2 Astra",
		"GPT-6.2 Sol",
	])
	for (const [optionIndex, { value: inspectionModel, isDisabled }] of inspectionModelOptions.entries()) {
		const updatedInspectionState = withInspectionModel(initialInspectionState, inspectionModel)
		// Price each subject at the chosen reader’s rates.
		const expectedEstimateCents = [53395, 90825, 193873, 48678][optionIndex]
		expect(isDisabled).toBe(false)
		expect(updatedInspectionState.inspectionPreview?.estimateCents).toBe(expectedEstimateCents)
		expect(
			toInspectionCreatePayload({
				state: updatedInspectionState,
				settings: DEFAULT_NEW_INSPECTION_SETTINGS,
				initialTeam: undefined,
			}),
		).toMatchObject({
			inspectionModel,
			expectedEstimateCents,
			expectedCommitSha: "abc1234",
			expectedInspectionPayer: "platform",
		})
	}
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
	test("the estimate uses one label at every price", () => {
		expect(toInspectionEstimateLabel(500)).toBe("Estimate:")
		expect(toInspectionEstimateLabel(501)).toBe("Estimate:")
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
		expect(toPickerTotal(pickedState)?.totalText).toBe(toInspectionSizeText(12_400_000))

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

test("Tech Stack previews preserve the selected type and identify unsupported workspaces", () => {
	const state = { ...EMPTY_NEW_INSPECTION, inspectionKind: "upgrades" as const }
	expect(toInspectionPreviewPayload(state)).toEqual({ repositoryUrl: "", inspectionKind: "upgrades" })
	expect(toInspectionRefusalLine({ refusal: "unsupportedStack" })).toBe(
		"Choose a JavaScript, TypeScript, Vue, Svelte, Go, Python, Rust, Java, Kotlin, PHP, C#, Ruby or Swift workspace with a package.json, go.mod, " +
			"pyproject.toml, Pipfile, requirements file, Cargo.toml, pom.xml, build.gradle, build.gradle.kts, " +
			"composer.json, .csproj, Gemfile, .gemspec, Package.swift or Podfile no larger than 200 KB. Swift also accepts project.pbxproj up to 4 MB or project.xcproj up to 2 MB.",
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

import { inspectionEstimateRange } from "@carlnotes/contracts/inspectionEstimates"
import { inspectionPriceText } from "./newInspection"

test("show only measured bounds in dollars on both start choices", () => {
	const price = (amount: number) =>
		inspectionPriceText({ estimateCents: amount, ...inspectionEstimateRange("performance", amount) })
	expect(price(36111)).toBe("between $266 and $467")
	expect(price(1200)).toBe("$12")
	expect(inspectionPriceText({ estimateCents: 1200, estimateLowCents: 1000, estimateHighCents: 1499 })).toBe("$12")
	expect(inspectionPriceText({ estimateCents: 1200, estimateLowCents: 1000, estimateHighCents: 1500 })).toBe(
		"between $10 and $15",
	)
})
test("wait for three comparable runs before using actual forecast errors", () => {
	const history = [600, 1500, 1800].map((actualCents) => ({
		estimatedCents: 1200,
		actualCents,
		totalCostDollars: actualCents / 100,
		inspectableBytes: 4096,
	}))
	for (const kind of ["quality", "security", "upgrades"] as const) {
		expect(inspectionEstimateRange(kind, 1200, history.slice(0, 2))).toEqual({})
	}
	expect(inspectionEstimateRange("performance", 2400, history)).toEqual({
		estimateLowCents: 1200,
		estimateHighCents: 3600,
	})
})

test("the selected model replaces both ends of the price range immediately", () => {
	// Use the measured selection of 4,697 files at c6a5946 with no reusable notes.
	const state = {
		...PREVIEWED_STATE,
		inspectionPreview: {
			...PREVIEW,
			inspectableBytes: 27_243_155,
			inspectableFileCount: 4697,
			canUseSharedReads: true,
			estimateLowCents: 1,
			estimateHighCents: 2,
			overBudgetCents: 3,
		},
	}
	const opus = withInspectionModel(state, "anthropicStandard")
	expect(opus.inspectionPreview).toMatchObject({
		estimateCents: 51508,
		estimateLowCents: 37794,
		estimateHighCents: 66677,
	})
	expect(opus.inspectionPreview?.overBudgetCents).toBeUndefined()

	// Change rates in both directions without reusing the previous range.
	const fable = withInspectionModel(opus, "anthropicPremium")
	expect(fable.inspectionPreview).toMatchObject({
		estimateCents: 137050,
		estimateLowCents: 100080,
		estimateHighCents: 177942,
	})
	expect(withInspectionModel(fable, "anthropicStandard")).toEqual(opus)
	expect(inspectionReadReason(["baseline", "model"])).toBe("The inspection model changed.")
})
