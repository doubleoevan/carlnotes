import { expect, test } from "bun:test"
import { z } from "zod"
import { fixPromptFormatDisplay } from "./fixPrompts"
import {
	INSPECTION_KINDS,
	INSPECTION_SIZE_LIMIT_BYTES,
	inspectionCreatePayload,
	inspectionKindDisplay,
	inspectionPauseReasonDisplay,
	inspectionPreviewPayload,
	inspectionStageDisplay,
	toDefaultInspectionEstimateCents,
	toInspectionReservationCents,
	toInspectionSizeText,
	toInspectionStartCents,
	toMegabyteText,
} from "./inspections"
import { toInspectionWorkflowId } from "./inspectionWork"
import { toTolerantResponseSchema } from "./tolerantReads"
import { topicResponse } from "./topics"

test("the Performance kind holds the constants of its design", () => {
	// the schedule, the pass's limits, and the default case
	const performance = INSPECTION_KINDS.performance
	expect(performance.frequencyDays).toBe(30)
	expect(performance.passCentLimit).toBe(50_000)
	expect(performance.passStepLimit).toBeNull()
	expect(performance.compactionTriggerTokens).toBe(300_000)
	expect(performance.fixPromptCases.default).toEqual({ shape: "measureFirst" })
})

test("the calibrated source estimates round the final cents once", () => {
	expect(toDefaultInspectionEstimateCents("performance", 14_800_000, "anthropicPremium")).toBe(5905)
	expect(toDefaultInspectionEstimateCents("performance", 2_900_000, "anthropicPremium")).toBe(2014)
	expect(toDefaultInspectionEstimateCents("performance", 1_234_567, "anthropicPremium")).toBe(1469)
	expect(toDefaultInspectionEstimateCents("quality", 1_000_000, "anthropicPremium")).toBe(1981)
	// Include the server handlers and shared helpers reached in frontend folders.
	expect(toDefaultInspectionEstimateCents("security", 1_000_000)).toBe(876)
	expect(toDefaultInspectionEstimateCents("security", 50000, "anthropicStandard")).toBe(632)
})

test("a selection at the size limit is estimated by the same formula as a smaller one", () => {
	// each byte past the short context adds the same cents. two smaller estimates give the estimate at the limit
	for (const inspectionKind of ["performance", "quality", "security"] as const) {
		const smallerEstimateCents = toDefaultInspectionEstimateCents(inspectionKind, 10_000_000)
		const centsPerMegabyte = (toDefaultInspectionEstimateCents(inspectionKind, 20_000_000) - smallerEstimateCents) / 10
		const addedMegabytes = (INSPECTION_SIZE_LIMIT_BYTES - 10_000_000) / 1_000_000
		const sizeLimitEstimateCents = toDefaultInspectionEstimateCents(inspectionKind, INSPECTION_SIZE_LIMIT_BYTES)

		// each estimate rounds up to a cent. the product can be off by a cent for every ten megabytes
		const roundingToleranceCents = addedMegabytes / 10 + 1
		const formulaEstimateCents = smallerEstimateCents + centsPerMegabyte * addedMegabytes
		expect(Math.abs(sizeLimitEstimateCents - formulaEstimateCents)).toBeLessThanOrEqual(roundingToleranceCents)
	}
})

test("GPT reader prices double only on bytes above the 272K prompt threshold", () => {
	expect(toDefaultInspectionEstimateCents("performance", 2_000_000, "openaiPremium")).toBe(2018)
	expect(toDefaultInspectionEstimateCents("performance", 2_000_000, "anthropicPremium")).toBe(1719)
	expect(toDefaultInspectionEstimateCents("performance", 2_000_000, "openaiStandard")).toBe(1180)
	expect(toDefaultInspectionEstimateCents("performance", 1_000_000, "openaiPremium")).toBe(1392)
})

test("the reader choice leaves script rates, the Tech Stack minimum and zero byte slope intact", () => {
	expect(toDefaultInspectionEstimateCents("performance", 1_000_000, "openaiStandard")).toBe(1023)
	expect(toDefaultInspectionEstimateCents("performance", 1_000_000, "anthropicStandard")).toBe(1146)
	// Add the short script and the reader's share of the package allowance once.
	expect(toDefaultInspectionEstimateCents("upgrades", 0, "openaiStandard")).toBe(536)
	expect(toDefaultInspectionEstimateCents("upgrades", 0, "anthropicPremium")).toBe(551)
	expect(toDefaultInspectionEstimateCents("upgrades", INSPECTION_SIZE_LIMIT_BYTES, "anthropicPremium")).toBe(551)
	expect(toDefaultInspectionEstimateCents("upgrades", 0, "anthropicStandard")).toBe(541)
})

test("a legacy start can reserve 53,000 cents and needs at least 3,500 cents", () => {
	// the pass's 50,000 cents, the architecture and recheck limit's 1,500, and the recording's 1,500
	expect(toInspectionReservationCents("performance")).toBe(53_000)

	// a low estimate still needs the 1,500 and the 1,500 kept back, with the 500 cent minimum left for the pass
	expect(toInspectionStartCents("performance", 500)).toBe(3500)
	expect(toInspectionStartCents("performance", 2400)).toBe(3500)
	expect(toInspectionStartCents("performance", 4000)).toBe(4000)
})

test("a measured size reads in megabytes against the limit", () => {
	// read the limit from the constant. a new limit changes no test
	const sizeLimitText = toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)
	expect(toMegabyteText(12_400_000)).toBe("12.4 MB")
	expect(toInspectionSizeText(12_400_000)).toBe(`12.4 MB of ${sizeLimitText}`)
	expect(toInspectionSizeText(INSPECTION_SIZE_LIMIT_BYTES)).toBe(`${sizeLimitText} of ${sizeLimitText}`)
})

test("a response with an inspection value the app does not know parses it as a label", () => {
	// a response from a later api with a later kind, stage, pause reason, and format
	const response = z.object({
		inspectionKind: inspectionKindDisplay,
		stage: inspectionStageDisplay,
		pauseReason: inspectionPauseReasonDisplay,
		format: fixPromptFormatDisplay,
	})
	const parsed = toTolerantResponseSchema(response).parse({
		inspectionKind: "accessibility",
		stage: "planning",
		pauseReason: "suspended",
		format: "pullRequest",
	})
	expect(parsed).toEqual({ inspectionKind: "unknown", stage: "unknown", pauseReason: "unknown", format: "unknown" })
})

test("a Topic read holds an inspection Topic's fields, which a later value or an older api leaves readable", () => {
	// the Topic read's inspection fields from a later api, with a later kind, pause reason, and failure reason
	const inspectionTopicFields = topicResponse.pick({
		inspectionKind: true,
		inspectionRepository: true,
		canReadFixPrompts: true,
		canUpdateInspectionFindings: true,
	})
	const parsed = toTolerantResponseSchema(inspectionTopicFields).parse({
		inspectionKind: "accessibility",
		inspectionRepository: {
			githubOwner: "acme",
			githubName: "shop",
			commitSha: "abc1234",
			inspectionStatus: "failed",
			pauseReason: "suspended",
			failureReason: "rateLimited",
		},
		canReadFixPrompts: true,
	})
	expect(parsed.inspectionKind).toBe("unknown")
	expect(parsed.inspectionRepository).toMatchObject({ pauseReason: "unknown", failureReason: "unknown" })

	// a read from an older api holds none of them
	expect(inspectionTopicFields.parse({})).toEqual({})
})

test("an Inspection's workflow id names its row", () => {
	expect(toInspectionWorkflowId("row-1")).toBe("inspection-row-1")
})

test("preview ignores retired fields and the create request can read both values sent by 0.1.0", () => {
	const request = { repositoryUrl: "https://github.com/example/project", inspectionKind: "quality" as const }
	const olderRequest = { ...request, legacyOption: true }
	expect(inspectionPreviewPayload.parse(olderRequest)).toEqual(request)

	// the create refuses the retired field, and reads both allowance values sent by 0.1.0
	expect(inspectionCreatePayload.safeParse(olderRequest).success).toBe(false)
	expect(inspectionCreatePayload.safeParse(request).success).toBe(true)
	expect(inspectionCreatePayload.safeParse({ ...request, usesFreePublicInspectionAllowance: false }).success).toBe(true)
	expect(inspectionCreatePayload.safeParse({ ...request, usesFreePublicInspectionAllowance: true }).success).toBe(true)
})
