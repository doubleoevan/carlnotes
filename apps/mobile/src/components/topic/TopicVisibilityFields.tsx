import { maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import { isFixedTopicSetting, isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { useTopicFields } from "@carlnotes/core/hooks/useTopicFields"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import type { TopicAttachmentFile } from "./TopicAttachmentEditor"
import { VisibilitySelect } from "./VisibilitySelect"

/**
 * Shows the max findings and the visibility, each only if the Topic's kind leaves the setting open.
 * An inspection Topic whose repository can't be read shows neither.
 */
export function TopicVisibilityFields({
	topic,
	topicFields,
}: {
	topic: TopicResponse | undefined
	topicFields: ReturnType<typeof useTopicFields<TopicAttachmentFile>>
}) {
	const isMaxFindingsFixed = isFixedTopicSetting(topic, "maxTopicFindings")
	if (topic?.inspectionRepository?.isVisibilityLocked || (isMaxFindingsFixed && topicFields.isAlwaysPublic)) {
		return null
	}
	return (
		<View className="flex-row flex-wrap gap-3">
			{!isMaxFindingsFixed && (
				<View className="min-w-32 flex-1 gap-2">
					<Text className="text-sm font-medium">Max findings</Text>
					<ChoiceSelect
						label="Max findings"
						value={String(topicFields.maxTopicFindings)}
						options={maxTopicFindingsOptions.map((maxTopicFindingsOption) => ({
							value: String(maxTopicFindingsOption),
							label: `Carl's top ${maxTopicFindingsOption}`,
						}))}
						onChange={(maxTopicFindingsValue) => topicFields.setMaxTopicFindings(Number(maxTopicFindingsValue))}
					/>
				</View>
			)}
			{!topicFields.isAlwaysPublic && (
				<VisibilitySelect
					isInspection={isInspectionTopic(topic)}
					isPrivateRepository={topic?.inspectionRepository?.isPrivateRepository}
					isSecurityInspection={topic?.inspectionKind === "security"}
					className="min-w-32 flex-1"
					visibility={topicFields.visibility}
					onChange={topicFields.setVisibility}
				/>
			)}
		</View>
	)
}
