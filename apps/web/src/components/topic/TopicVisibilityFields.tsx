import { maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import { isFixedTopicSetting, isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useId } from "react"
import { FieldLabel } from "@/components/common/FieldLabel"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import type { useTopicFields } from "./useTopicFields"
import { VisibilitySelect } from "./VisibilitySelect"

/**
 * Shows the max findings and the visibility side by side. An inspection Topic has its visibility alone, a Skill its max
 * findings, and Releases neither.
 */
export function TopicVisibilityFields({
	topic,
	topicFields,
}: {
	topic: TopicResponse | undefined
	topicFields: ReturnType<typeof useTopicFields>
}) {
	const maxTopicFindingsSelectId = useId()
	const isMaxFindingsFixed = isFixedTopicSetting(topic, "maxTopicFindings")
	if (topic?.inspectionRepository?.isVisibilityLocked || (isMaxFindingsFixed && topicFields.isAlwaysPublic)) {
		return null
	}
	return (
		<div className={isMaxFindingsFixed || topicFields.isAlwaysPublic ? undefined : "grid grid-cols-2 gap-3"}>
			<div hidden={isMaxFindingsFixed}>
				<FieldLabel htmlFor={maxTopicFindingsSelectId}>Max findings</FieldLabel>
				<Select
					value={String(topicFields.maxTopicFindings)}
					onValueChange={(maxTopicFindingsValue) => topicFields.setMaxTopicFindings(Number(maxTopicFindingsValue))}
				>
					<SelectTrigger id={maxTopicFindingsSelectId} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{maxTopicFindingsOptions.map((maxTopicFindingsOption) => (
							<SelectItem key={maxTopicFindingsOption} value={String(maxTopicFindingsOption)}>
								{`Carl's top ${maxTopicFindingsOption}`}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			{!topicFields.isAlwaysPublic && (
				<VisibilitySelect
					isInspection={isInspectionTopic(topic)}
					isPrivateRepository={topic?.inspectionRepository?.isPrivateRepository}
					isSecurityInspection={topic?.inspectionKind === "security"}
					visibility={topicFields.visibility}
					onChange={topicFields.setVisibility}
				/>
			)}
		</div>
	)
}
