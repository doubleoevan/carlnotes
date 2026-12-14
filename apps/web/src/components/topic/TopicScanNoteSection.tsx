import type { TopicDetails } from "@carlnotes/contracts/topics"
import { useTopicScanNotePlayback } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import {
	toTopicFindingUrls,
	toTopicScanNoteLabel,
	toTopicScanNoteMarkdownOptions,
} from "@carlnotes/core/lib/topicScanRecap"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { toNotesMarkdown } from "@/lib/notesMarkdown"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import { NumberedTopicFindingList, ScrollNote, TopicScanNote } from "./TopicScanRecap"

/**
 * Keeps the opening playback control outside the clipped preview.
 */
export function TopicScanNoteSection({
	topic,
	isCard,
	isSignedIn,
}: {
	topic: TopicDetails
	isCard: boolean
	isSignedIn: boolean
}) {
	const { topicScanNotePlayback, topicSpeechPage } = useTopicScanNotePlayback(topic, isSignedIn)
	if (!topic.scanSummary && topic.findings.length === 0) {
		return null
	}

	// copy includes the prompt and ranked links, while playback reads one passage at a time
	const Note = isCard ? TopicScanNote : ScrollNote
	const notesMarkdown = toNotesMarkdown(toTopicScanNoteMarkdownOptions(topic))
	return (
		<InfoSection
			label={toTopicScanNoteLabel(topic.findings.length)}
			labelAction={topicScanNotePlayback && <SpeechPlaybackButton {...topicScanNotePlayback} />}
		>
			<Note note={topic.scanSummary ?? ""} allowedUrls={toTopicFindingUrls(topic)} copyMarkdown={notesMarkdown}>
				<NumberedTopicFindingList topicFindings={topic.findings} topicSpeechPage={topicSpeechPage} />
			</Note>
		</InfoSection>
	)
}
