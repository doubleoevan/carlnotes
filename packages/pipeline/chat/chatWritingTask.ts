import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { ChatTurnInput } from "./chatMessages"

export type ChatWritingTask = "topicChat" | "teamChat" | "topicPostChat" | "newTopicChat"

type ChatPage = Pick<ChatTurnInput, "teamId" | "newTopic" | "topicPost" | "podcastEpisodeChapter">

/** Reserve and bill the same writer for each kind of turn. */
export function chatWritingTask(page: ChatPage, inspectionKind?: InspectionKind | null): ChatWritingTask {
	if (inspectionKind || page.podcastEpisodeChapter) {
		return "topicChat"
	}
	// Follow the same order as reply context selection.
	if (page.newTopic) {
		return "newTopicChat"
	}
	if (page.teamId) {
		return "teamChat"
	}
	return page.topicPost ? "topicPostChat" : "topicChat"
}
