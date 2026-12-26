// a new inspection's schedule field: Weekly offered and saved where the preview allows it, and a fixed frequency where
// it does not

import { expect, test } from "bun:test"
import type { ReactElement } from "react"
import { type InspectionScheduleFieldProps, toInspectionFrequencyOptions } from "../lib/inspectionScheduleField"
import { DEFAULT_NEW_INSPECTION_SETTINGS, type NewInspectionSettings } from "../lib/newInspection"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"
import { NewInspectionTopicFields } from "./NewInspectionTopicFields"

// a schedule field that renders nothing, so the test reads the props the shared fields give it
const ScheduleField = () => null

// the schedule field's props for a monthly preview, and the settings its changes saved
function toScheduleFieldProps(
	canScheduleWeekly: boolean,
	savedInspectionSettings: NewInspectionSettings[] = [],
): InspectionScheduleFieldProps {
	const topicFields = NewInspectionTopicFields({
		topicName: "Bean Market",
		inspectionKind: "upgrades",
		canScheduleWeekly,
		frequency: "monthly",
		settings: DEFAULT_NEW_INSPECTION_SETTINGS,
		topicTeam: {} as never,
		initialTeam: undefined,
		isDisabled: false,
		onSettingsChange: (inspectionSettings) => savedInspectionSettings.push(inspectionSettings),
		elements: { ScheduleField } as unknown as NewInspectionDialogElements,
	}) as ReactElement<{ children: ReactElement[] }>
	const scheduleField = topicFields.props.children.find((topicField) => topicField.type === ScheduleField)
	return (scheduleField as ReactElement<InspectionScheduleFieldProps>).props
}

test("a preview that allows weekly offers Weekly, and picking it saves the frequency", () => {
	const savedInspectionSettings: NewInspectionSettings[] = []
	const scheduleFieldProps = toScheduleFieldProps(true, savedInspectionSettings)

	// the select lists what the field's own props allow
	const frequencyOptions = toInspectionFrequencyOptions("monthly", scheduleFieldProps)
	expect(frequencyOptions.map((frequencyOption) => frequencyOption.value)).toEqual(["monthly", "weekly"])

	// the pick goes into the new inspection's settings
	scheduleFieldProps.onFrequencyChange?.("weekly")
	expect(savedInspectionSettings).toEqual([{ ...DEFAULT_NEW_INSPECTION_SETTINGS, scheduledFrequency: "weekly" }])
})

test("a preview that does not allow weekly keeps its frequency fixed", () => {
	const scheduleFieldProps = toScheduleFieldProps(false)
	expect(scheduleFieldProps.canScheduleWeekly).toBe(false)
	expect(scheduleFieldProps.onFrequencyChange).toBeUndefined()
})
