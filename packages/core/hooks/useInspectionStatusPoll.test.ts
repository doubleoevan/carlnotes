import { expect, test } from "bun:test"
import { isInspectionPollPending } from "./useInspectionStatusPoll"

test("web and mobile refresh at publication before delayed recording and again when the episode and film finish", () => {
	const runningInspection = { isRunning: true }
	const recording = { isRunning: false, mediaStage: "recording" as const }
	const rendering = { isRunning: false, mediaStage: "rendering" as const }
	expect(isInspectionPollPending(runningInspection, { status: "running", stage: "comparing" })).toBe(true)
	expect(isInspectionPollPending(runningInspection, { status: "succeeded", stage: "recording" })).toBe(false)

	// Request one refresh per transition and no additional report polling.
	expect(isInspectionPollPending(recording, { status: "succeeded", stage: "recording" })).toBe(true)
	expect(isInspectionPollPending(recording, { status: "succeeded", stage: "rendering" })).toBe(false)
	expect(isInspectionPollPending(rendering, { status: "succeeded", stage: "rendering" })).toBe(true)
	expect(isInspectionPollPending(rendering, { status: "succeeded", stage: "done" })).toBe(false)
})

test("failed or skipped recording leaves a published report and stops all polling", () => {
	for (const stage of ["recording", "rendering", undefined] as const) {
		const state = { isRunning: false, mediaStage: stage }
		expect(isInspectionPollPending(state, { status: "succeeded", stage: "done" })).toBe(false)
		expect(isInspectionPollPending(state, { status: "failed", stage: "recording" })).toBe(false)
		expect(isInspectionPollPending(state, { status: "running", stage: "pinning" })).toBe(false)
	}
})
