// the inspection schedule field's tests: the Clipboard's schedule line and the week and weekday choices
import { describe, expect, test } from "bun:test"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import {
	INSPECTION_FREQUENCY_OPTIONS,
	toInspectionFrequencyOptions,
	toInspectionScheduleLabel,
	toTopicInspectionScheduleLabel,
} from "./inspectionScheduleField"
import { INSPECTION_STORY_REPOSITORY } from "./inspectionTopicPageStories"
import { DAY_OF_WEEK_OPTIONS, WEEK_OF_MONTH_OPTIONS } from "./topicSchedule"

describe("inspection schedule field", () => {
	test("the schedule line names the week of the month, the weekday, and the UTC time", () => {
		// the first week by default, and the week the owner picked
		const schedule = { scheduledTime: "09:00:00", scheduledDayOfWeek: "monday" } as const
		expect(toInspectionScheduleLabel({ inspectionKind: "performance", ...schedule })).toBe(
			"Monthly on the first Monday at 9:00 AM UTC",
		)
		expect(
			toInspectionScheduleLabel({ inspectionKind: "performance", ...schedule, scheduledWeekOfMonth: "last" }),
		).toBe("Monthly on the last Monday at 9:00 AM UTC")

		// a weekday or a week this release does not know leaves the day out, and an unknown kind has no line
		expect(
			toInspectionScheduleLabel({ inspectionKind: "performance", ...schedule, scheduledDayOfWeek: "unknown" }),
		).toBe("Monthly at 9:00 AM UTC")
		expect(
			toInspectionScheduleLabel({ inspectionKind: "performance", ...schedule, scheduledWeekOfMonth: "unknown" }),
		).toBe("Monthly at 9:00 AM UTC")
		expect(toInspectionScheduleLabel({ inspectionKind: "unknown", ...schedule })).toBeNull()
	})

	test("weekly schedules omit the monthly ordinal and push schedules omit the time", () => {
		const fields = { inspectionKind: "performance", scheduledTime: "09:00:00", scheduledDayOfWeek: "monday" } as const
		expect(toInspectionScheduleLabel({ ...fields, frequency: "weekly" })).toBe("Weekly on Monday at 9:00 AM UTC")
		expect(toInspectionScheduleLabel({ ...fields, frequency: "push" })).toBe("On push to the default branch")
		expect(toInspectionFrequencyOptions("weekly").map((row) => row.label)).toEqual(["Weekly"])
	})
	test("weekly is optional and a monthly Tech Stack schedule names its week", () => {
		// both the new and edit fields keep monthly available after switching to weekly
		for (const frequency of ["monthly", "weekly"] as const) {
			const options = toInspectionFrequencyOptions(frequency, { canScheduleWeekly: true })
			expect(options.map((row) => row.label)).toEqual(["Monthly", "Weekly"])
		}
		expect(
			toInspectionScheduleLabel({
				inspectionKind: "upgrades",
				frequency: "monthly",
				scheduledDayOfWeek: "friday",
				scheduledWeekOfMonth: "last",
				scheduledTime: "09:00",
			}),
		).toBe("Monthly on the last Friday at 9:00 AM UTC")
	})

	test("an inspection Topic's line reads its inspection's frequency and week, not its scan's", () => {
		// a whole Topic, whose own frequency and week are a scan's defaults
		const toTopicLabel = (frequency: InspectionFrequency): string | null =>
			toTopicInspectionScheduleLabel(
				toTestTopicResponse({
					frequency: "daily",
					scheduledWeekOfMonth: "first",
					scheduledTime: "20:00",
					scheduledDayOfWeek: "thursday",
					scheduledTimeZone: "America/Los_Angeles",
					inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, frequency, scheduledWeekOfMonth: "last" },
				}),
				"upgrades",
			)

		// each frequency in its own words
		expect(toTopicLabel("weekly")).toBe("Weekly on Thursday at 8:00 PM PT")
		expect(toTopicLabel("monthly")).toBe("Monthly on the last Thursday at 8:00 PM PT")
		expect(toTopicLabel("push")).toBe("On push to the default branch")
	})

	test("On push shows where the GitHub App is installed or already picked", () => {
		const frequencyChoices = { canScheduleWeekly: false, canStartOnPush: true }
		expect(toInspectionFrequencyOptions("monthly", frequencyChoices).map((row) => row.label)).toEqual([
			"Monthly",
			"On push",
		])
		expect(toInspectionFrequencyOptions("push", {}).map((row) => row.label)).toEqual(["Monthly", "On push"])
		expect(toInspectionFrequencyOptions("weekly", {}).map((row) => row.label)).toEqual(["Monthly", "Weekly"])
		expect(toInspectionFrequencyOptions("push").map((row) => row.label)).toEqual(["On push"])
	})

	test("the monthly schedule includes the week of the month and the weekday", () => {
		expect(INSPECTION_FREQUENCY_OPTIONS.filter(({ isDisabled }) => !isDisabled).map(({ label }) => label)).toEqual([
			"Monthly",
		])
		expect(WEEK_OF_MONTH_OPTIONS.map(({ label }) => label)).toEqual(["First", "Second", "Third", "Fourth", "Last"])
		expect(DAY_OF_WEEK_OPTIONS.find(({ value }) => value === "friday")?.label).toBe("Friday")
	})
})
