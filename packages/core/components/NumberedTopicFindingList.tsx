import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toPlainText } from "@carlnotes/contracts/spokenText"
import type { ComponentType, ReactNode } from "react"
import type { SpeechPlaybackButtonOptions } from "../hooks/useSpeechPlaybackButton"
import { type TopicSpeechPage, toTopicFindingNotePlayback } from "../hooks/useTopicScanNotePlayback"
import { toTopicFindingTitle } from "../lib/topicFindingCopy"

// platform elements preserve semantic lists and native text/link targets
type Container = ComponentType<{ children: ReactNode }>
export type NumberedTopicFindingListComponents = {
	List: Container
	Row: Container
	Link: ComponentType<{ href: string; title: string; children: ReactNode }>
	Source: ComponentType<{ children: ReactNode; topicFindingNotePlayback: SpeechPlaybackButtonOptions | null }>
	Explanation: Container
}

export type NumberedTopicFindingListProps = {
	topicFindings: TopicFinding[]
	topicSpeechPage?: TopicSpeechPage
}

/**
 * Renders ranked Topic Finding links, source labels, and explanations from the same composition.
 */
export function NumberedTopicFindingList({
	topicFindings,
	topicSpeechPage,
	components: { List, Row, Link, Source, Explanation },
}: NumberedTopicFindingListProps & {
	components: NumberedTopicFindingListComponents
}) {
	if (topicFindings.length === 0) {
		return null
	}
	return (
		<List>
			{topicFindings.map((topicFinding, index) => {
				// keep the explanation's playback control separate from the outbound link
				const title = toTopicFindingTitle(topicFinding)
				const topicFindingNotePlayback = toTopicFindingNotePlayback(topicSpeechPage, topicFinding)
				return (
					<Row key={topicFinding.findingId}>
						{/* the title opens the stored destination */}
						<Link href={topicFinding.url} title={title}>
							{index + 1}. {title}
						</Link>
						{/* keep the host and explanation below their Topic Finding */}
						{(topicFinding.source || topicFindingNotePlayback) && (
							<Source topicFindingNotePlayback={topicFindingNotePlayback}>{topicFinding.source}</Source>
						)}
						<Explanation>{toPlainText(topicFinding.relevanceExplanation)}</Explanation>
					</Row>
				)
			})}
		</List>
	)
}
