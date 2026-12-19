import { expect, test } from "bun:test"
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
	toInspectionKindOptions,
	toInspectionPreviewPayload,
	toInspectionVisibilityMessage,
	toPickableInspectionKindOptions,
	withInspectionKind,
	withInspectionPreviewResult,
	withRepositoryUrl,
	withSecurityModelUnavailable,
} from "./newInspection"
import { NEW_INSPECTION_STORY_STATES } from "./newInspectionStories"
import { PREVIEW, PREVIEWED_STATE } from "./newInspectionTestFixtures"

test("Security previews and creates security on Claude Opus and never public, and switching back restores both", () => {
	// Start with a different model to check Security's restriction.
	const draft = withInspectionModel(NEW_INSPECTION_STORY_STATES.modulesPicked, "openaiStandard")
	const security = withInspectionKind(draft, "security")
	expect(security.inspectionPreview?.topicName).toBe("Bean Market Security inspection")
	expect(toInspectionModelField(security)).toMatchObject({
		value: "anthropicStandard",
		description: "Security models are restricted.",
	})
	expect(toInspectionVisibilityMessage(true, true)).toBe("Security inspections can't be public.")

	// Pin the same model in the preview and creation request.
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

	// Release the restriction when the kind changes.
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
	// Distinguish the connected model from the platform choice.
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

	// Keep the kind when changing repositories.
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

test("the picker offers Security with its flag on and shows Security (soon) that can't be picked with it off", () => {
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

	// Disable Security for this preview.
	expect(toInspectionKindOptions(false).map(({ label }) => label)).toEqual([
		"Performance",
		"Code Quality",
		"Security (soon)",
		"Tech Stack",
	])
	expect(toInspectionKindOptions(false).find(({ value }) => value === "security")?.isDisabled).toBe(true)

	// Enable Security for this preview.
	expect(toInspectionKindOptions(true).find(({ value }) => value === "security")).toEqual({
		value: "security",
		label: "Security",
		isDisabled: false,
	})
})
