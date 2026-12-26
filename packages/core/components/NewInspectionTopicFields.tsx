import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toInspectionVisibility } from "@carlnotes/contracts/inspections"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import type { TopicTeamField } from "../hooks/useTopicTeamChoice"
import { NEW_INSPECTION_COPY, type NewInspectionSettings } from "../lib/newInspection"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"

/** Show the Topic settings available for the selected repository. */
export function NewInspectionTopicFields({
	canScheduleWeekly,
	frequency,
	isPrivateRepository,
	inspectionKind,
	topicName,
	settings,
	topicTeam,
	initialTeam,
	isDisabled,
	onSettingsChange,
	elements: { Line, TitleField, TagsField, ScheduleField, VisibilityField, SharingField },
}: {
	topicName: string
	isPrivateRepository?: boolean
	inspectionKind: InspectionKind
	canScheduleWeekly?: boolean
	frequency?: InspectionFrequency
	settings: NewInspectionSettings
	topicTeam: TopicTeamField
	initialTeam: TopicDraftTeam | undefined
	isDisabled: boolean
	onSettingsChange: (settings: NewInspectionSettings) => void
	elements: NewInspectionDialogElements
}) {
	// each field writes its own setting
	const inspectionTopicVisibility = toInspectionVisibility({
		visibility: settings.visibility,
		isPrivateRepository,
		inspectionKind,
	})
	const setSetting = (changed: Partial<NewInspectionSettings>): void => onSettingsChange({ ...settings, ...changed })
	return (
		<>
			<TitleField
				label={NEW_INSPECTION_COPY.titleLabel}
				value={topicName}
				isDisabled={isDisabled}
				onChange={(name) => setSetting({ name })}
			/>
			<TagsField label={NEW_INSPECTION_COPY.tagsLabel} tags={settings.tags} onChange={(tags) => setSetting({ tags })} />
			<ScheduleField
				canScheduleWeekly={canScheduleWeekly}
				frequency={canScheduleWeekly ? (settings.scheduledFrequency ?? frequency) : frequency}
				onFrequencyChange={canScheduleWeekly ? (scheduledFrequency) => setSetting({ scheduledFrequency }) : undefined}
				scheduledTime={settings.scheduledTime}
				scheduledDayOfWeek={settings.scheduledDayOfWeek}
				scheduledWeekOfMonth={settings.scheduledWeekOfMonth}
				isDisabled={isDisabled}
				onScheduledTimeChange={(scheduledTime) => setSetting({ scheduledTime })}
				onScheduledDayOfWeekChange={(scheduledDayOfWeek) => setSetting({ scheduledDayOfWeek })}
				onScheduledWeekOfMonthChange={(scheduledWeekOfMonth) => setSetting({ scheduledWeekOfMonth })}
			/>
			<VisibilityField
				isInspection
				visibility={inspectionTopicVisibility}
				isPrivateRepository={isPrivateRepository}
				isSecurityInspection={inspectionKind === "security"}
				isDisabled={isDisabled}
				onChange={(visibility) => setSetting({ visibility })}
			/>

			{/* a private Topic names the Team it joins, and any other picks its Teams and its invites */}
			{inspectionTopicVisibility === "private" ? (
				initialTeam && <Line tone="muted" text={`${NEW_INSPECTION_COPY.teamLine} ${initialTeam.name}`} />
			) : (
				<SharingField
					teamField={topicTeam}
					emailInvites={settings.emailInvites}
					usernameInvites={settings.usernameInvites}
					onEmailInvitesChange={(emailInvites) => setSetting({ emailInvites })}
					onUsernameInvitesChange={(usernameInvites) => setSetting({ usernameInvites })}
				/>
			)}
		</>
	)
}
