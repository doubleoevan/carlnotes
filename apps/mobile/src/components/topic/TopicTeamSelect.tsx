import type { TopicTeamField } from "@carlnotes/core/hooks/useTopicTeamChoice"
import { MISSING_FIELD_NOTES } from "@carlnotes/core/lib/saveTopic"
import { NEW_TEAM_OPTION, toTeamChoices } from "@carlnotes/core/lib/topicTeamChoices"
import { useContext } from "react"
import { View } from "react-native"
import { MultiCombobox } from "@/components/common/MultiCombobox"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { TeamInviteFields } from "@/components/invite/TeamInviteFields"
import { SectionTargetContext } from "@/components/layout/SectionAnchor"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"

/**
 * Presents the shared Topic team's selection and new-team fields with native controls.
 * The form's sheet opens at these fields if the Topic needs a team.
 */
export function TopicTeamSelect({ teamField }: { teamField: TopicTeamField }) {
	const sectionTargetRef = useContext(SectionTargetContext)
	return (
		<View ref={teamField.isTeamMissing ? sectionTargetRef : undefined} collapsable={false} className="gap-3">
			<MultiCombobox
				label="Teams"
				options={[...toTeamChoices(teamField.offeredTeams), NEW_TEAM_OPTION]}
				values={teamField.selectedTeamIds}
				onUpdateValues={teamField.setSelectedTeamIds}
				placeholder="Pick teams…"
				emptyLabel={teamField.isLoading ? "Loading…" : "No teams to pick."}
				isChoiceMissing={teamField.isTeamMissing}
			/>
			{teamField.isTeamMissing && (
				<Text accessibilityRole="alert" className="text-sm text-destructive">
					{MISSING_FIELD_NOTES.team}
				</Text>
			)}
			{teamField.loadError && <Text className="text-destructive">{teamField.loadError}</Text>}
			{teamField.isNewTeamSelected && (
				<>
					<SessionTextInput
						label="Name"
						placeholder="what to call it…"
						value={teamField.newTeamName}
						onChangeText={teamField.setNewTeamName}
						onBlur={teamField.checkNewTeamName}
					/>
					{teamField.newTeamRejection && <Text className="text-destructive">{teamField.newTeamRejection}</Text>}
					<TeamInviteFields
						teamId={null}
						teamName={teamField.newTeamName}
						pendingInvites={teamField.pendingInvites}
						onPendingInvitesChange={teamField.setPendingInvites}
					/>
					<View className="flex-row items-center gap-2">
						<PreferenceSwitch
							label="Public"
							isChecked={teamField.isNewTeamPublic}
							onChange={teamField.setIsNewTeamPublic}
						/>
						<Text>Public</Text>
					</View>
				</>
			)}
		</View>
	)
}
