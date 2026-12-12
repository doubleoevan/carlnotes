import { fetchVoiceChatConfiguration } from "@carlnotes/client/voiceClient"
import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toSpokenParts } from "@carlnotes/contracts/spokenText"
import type { TopicDetails } from "@carlnotes/contracts/topics"
import { useQuery } from "@tanstack/react-query"
import { toTopicFindingTitle } from "../lib/topicFindingCopy"
import type { SpeechPlaybackButtonOptions } from "./useSpeechPlaybackButton"

export type TopicSpeechPage = Extract<SpeechPlaybackButtonOptions["page"], { kind: "topic" | "publicTopicNote" }>

export const VOICE_CHAT_CONFIGURATION_QUERY_KEY = ["voice-chat-configuration"] as const

/**
 * Shares the server's voice setting across public and signed-in summary views.
 */
function useTopicSpeechPage(topicId: string, isSignedIn: boolean): TopicSpeechPage | undefined {
	const { data: isVoiceChatConfigured } = useQuery({
		queryKey: VOICE_CHAT_CONFIGURATION_QUERY_KEY,
		queryFn: fetchVoiceChatConfiguration,
		staleTime: Infinity,
		retry: false,
	})
	if (!isVoiceChatConfigured) {
		return undefined
	}
	return isSignedIn ? { kind: "topic", topicId } : { kind: "publicTopicNote", topicId }
}

/**
 * Shares one voice check between the opening summary and its ranked Topic Findings.
 */
export function useTopicScanNotePlayback(
	topic: TopicDetails,
	isSignedIn: boolean,
): { topicScanNotePlayback: SpeechPlaybackButtonOptions | null; topicSpeechPage: TopicSpeechPage | undefined } {
	const topicSpeechPage = useTopicSpeechPage(topic.id, isSignedIn)
	return {
		topicScanNotePlayback: topicSpeechPage ? toTopicScanNotePlayback(topic, topicSpeechPage) : null,
		topicSpeechPage,
	}
}

/**
 * Identifies the opening summary across the Topic popup and card, including its scan and current text.
 */
export function toTopicScanNotePlayback(
	topic: Pick<TopicDetails, "id" | "name" | "scanSummary" | "lastScanAt">,
	page: TopicSpeechPage,
): SpeechPlaybackButtonOptions | null {
	if (!topic.scanSummary || toSpokenParts(topic.scanSummary).length === 0) {
		return null
	}
	return {
		spokenAnswerKey: `topic-scan-note-${topic.id}-${topic.lastScanAt}-${topic.scanSummary}`,
		page,
		text: topic.scanSummary,
		topicNoteLabel: { kind: "topicScanNote", topicNoteTitle: topic.name },
	}
}

/**
 * Shares one playback position across the Topic Finding popup, ranked row and Topic card.
 */
export function toTopicFindingNotePlayback(
	page: TopicSpeechPage | undefined,
	topicFinding: TopicFinding,
): SpeechPlaybackButtonOptions | null {
	if (!page || toSpokenParts(topicFinding.relevanceExplanation).length === 0) {
		return null
	}
	return {
		spokenAnswerKey: `topic-finding-note-${topicFinding.findingId}-${topicFinding.relevanceExplanation}`,
		page: page.kind === "publicTopicNote" ? { ...page, topicFindingId: topicFinding.findingId } : page,
		text: topicFinding.relevanceExplanation,
		topicNoteLabel: { kind: "topicFindingNote", topicNoteTitle: toTopicFindingTitle(topicFinding) },
	}
}

/**
 * Gives an open Topic Finding the same playback selection as its ranked row.
 */
export function useTopicFindingNotePlayback(
	topicId: string,
	topicFinding: TopicFinding,
	isSignedIn: boolean,
): SpeechPlaybackButtonOptions | null {
	const topicSpeechPage = useTopicSpeechPage(topicId, isSignedIn)
	return toTopicFindingNotePlayback(topicSpeechPage, topicFinding)
}

/**
 * Returns the playback of a Topic Post's Carl's Take for a signed-in reader whose server speaks, or null.
 */
export function useCarlsTakePlayback({
	topicId,
	topicPostId,
	title,
	summary,
	isSignedIn,
}: {
	topicId: string
	topicPostId: string
	title: string
	summary: string | null
	isSignedIn: boolean
}): SpeechPlaybackButtonOptions | null {
	// the public speech route reads only the notes it can check, so a visitor gets no button
	const topicSpeechPage = useTopicSpeechPage(topicId, isSignedIn)
	if (topicSpeechPage?.kind !== "topic" || !summary || toSpokenParts(summary).length === 0) {
		return null
	}
	return {
		spokenAnswerKey: `carls-take-${topicPostId}-${summary}`,
		page: topicSpeechPage,
		text: summary,
		topicNoteLabel: { kind: "carlsTake", topicNoteTitle: title },
	}
}
