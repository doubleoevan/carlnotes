// the Team Up button that opens the sheet of the user's led teams for a Topic, as the Topic screen and a Topic Post
// screen's top row draw it
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { Users } from "lucide-react-native"
import { useState } from "react"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { ADD_TOPIC_TO_TEAM_LABEL } from "@/components/search/pageActionOptions"
import {
	PLAIN_PAGE_BUTTON_CLASS,
	PLAIN_PAGE_BUTTON_ICON_CLASS,
	PLAIN_PAGE_BUTTON_TEXT_CLASS,
} from "@/pageButtonClasses"
import { AddTopicToTeamDialog } from "./AddTopicToTeamDialog"

/**
 * Renders Team Up in the plain page button style, which opens the sheet that adds the Topic to a led team or removes it.
 */
export function AddTopicToTeamButton({
	topic,
	onTopicTeamsChanged,
}: {
	topic: Pick<TopicResponse, "id" | "name" | "roomTeams" | "team">
	onTopicTeamsChanged: () => void
}) {
	const [isAddingToTeam, setIsAddingToTeam] = useState(false)
	return (
		<>
			<Button
				variant="outline"
				className={PLAIN_PAGE_BUTTON_CLASS}
				accessibilityLabel={ADD_TOPIC_TO_TEAM_LABEL}
				onPress={() => setIsAddingToTeam(true)}
			>
				<Icon as={Users} className={PLAIN_PAGE_BUTTON_ICON_CLASS} />
				<Text className={PLAIN_PAGE_BUTTON_TEXT_CLASS}>Team Up</Text>
			</Button>
			{isAddingToTeam && (
				<AddTopicToTeamDialog
					topic={topic}
					onTopicTeamsChanged={onTopicTeamsChanged}
					onClose={() => setIsAddingToTeam(false)}
				/>
			)}
		</>
	)
}
