import { expect, test } from "bun:test"
import { z } from "zod"
import { fixPromptFormatDisplay } from "./fixPrompts"
import {
	INSPECTION_KINDS,
	inspectionCreatePayload,
	inspectionFindingsQuery,
	inspectionKindDisplay,
	inspectionPauseReasonDisplay,
	inspectionPreviewPayload,
	inspectionStageDisplay,
	toDefaultInspectionEstimateCents,
	toGitHubPermalink,
	toInspectionReservationCents,
	toInspectionSizeText,
	toInspectionStartCents,
	toShownLines,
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

test("the default estimate is 900 cents and 1,200 cents a megabyte, never under 500", () => {
	expect(toDefaultInspectionEstimateCents("performance", 14_800_000)).toBe(18_660)
	expect(toDefaultInspectionEstimateCents("performance", 2_900_000)).toBe(4380)
	expect(toDefaultInspectionEstimateCents("performance", 3_000_000)).toBe(4500)
	expect(toDefaultInspectionEstimateCents("performance", 100_000)).toBe(1020)
	expect(toDefaultInspectionEstimateCents("performance", 50_000)).toBe(960)
	expect(toDefaultInspectionEstimateCents("performance", 1_234_567)).toBe(2382)
})

test("a start reserves 53,500 cents and needs its estimate, never less than 3,000 cents", () => {
	// the pass's 50,000 cents, the architecture and recheck limit's 1,500, and the recording's 1,500
	expect(toInspectionReservationCents("performance")).toBe(53_000)

	// a low estimate still needs the 1,500 and the 1,500 kept back, with the 500 cent minimum left for the pass
	expect(toInspectionStartCents("performance", 500)).toBe(3500)
	expect(toInspectionStartCents("performance", 2400)).toBe(3500)
	expect(toInspectionStartCents("performance", 4000)).toBe(4000)
})

test("a measured size reads in megabytes against the limit", () => {
	expect(toInspectionSizeText(12_400_000)).toBe("12.4 MB of 50.0 MB")
	expect(toInspectionSizeText(50_000_000)).toBe("50.0 MB of 50.0 MB")
})

test("the shown lines are 15 around the focus line inside the range", () => {
	expect(toShownLines({ startLine: 120, endLine: 180, focusLine: 150 })).toEqual({ startLine: 143, endLine: 157 })
	expect(toShownLines({ startLine: 120, endLine: 180, focusLine: 120 })).toEqual({ startLine: 120, endLine: 134 })
	expect(toShownLines({ startLine: 120, endLine: 180, focusLine: 178 })).toEqual({ startLine: 166, endLine: 180 })
	expect(toShownLines({ startLine: 40, endLine: 48, focusLine: 44 })).toEqual({ startLine: 40, endLine: 48 })
	expect(toShownLines({ startLine: 10, endLine: 24, focusLine: 24 })).toEqual({ startLine: 10, endLine: 24 })
})

test("a permalink names the commit and the shown lines", () => {
	const permalink = toGitHubPermalink({
		githubOwner: "acme",
		githubName: "shop",
		commitSha: "abc1234",
		filePath: "src/orders #2.ts",
		startLine: 143,
		endLine: 157,
	})
	expect(permalink).toBe("https://github.com/acme/shop/blob/abc1234/src/orders%20%232.ts#L143-L157")
})

test("the findings query reads one or more statuses and refuses an unknown one", () => {
	expect(inspectionFindingsQuery.parse({ statuses: "open,reopened" }).statuses).toEqual(["open", "reopened"])
	expect(inspectionFindingsQuery.parse({}).statuses).toBeUndefined()
	expect(inspectionFindingsQuery.safeParse({ statuses: "closed" }).success).toBe(false)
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
