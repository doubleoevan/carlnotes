// a topic finding's link preview, the Topic finding note, the sender's private annotation, and the stats

import type { FindingSkill, TopicFinding } from "@carlnotes/contracts/findings"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { useFindingLinkPreview } from "@carlnotes/core/hooks/useFindingLinkPreview"
import { type FindingTopicFields, useFindingTopic } from "@carlnotes/core/hooks/useFindingTopic"
import { useTopicFindingNotePlayback } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import { toDateLabel } from "@carlnotes/core/lib/labels"
import { EMPTY_TOPIC_FINDING_NOTE, TOPIC_NOTE_LABEL } from "@carlnotes/core/lib/topicFindingCopy"
import { toTopicFindingNoteMarkdownOptions } from "@carlnotes/core/lib/topicScanRecap"
import { togglePodcastEpisodeFindingPlayback } from "@carlnotes/core/stores/podcastEpisodePlayActions"
import { cn } from "@carlnotes/nightshift/classNames"
import { useContext } from "react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { SpeechPlaybackButton } from "@/components/chat/SpeechPlaybackButton"
import { LinkOpenerContext } from "@/components/common/AnchorLink"
import { LinkPreviewCard } from "@/components/common/LinkPreviewCard"
import { LinkPreviewLoading } from "@/components/common/LinkPreviewLoading"
import { ScrollBox } from "@/components/common/ScrollBox"
import { toNotesMarkdown } from "@/lib/notesMarkdown"
import { SECTION_LABEL_CLASS } from "@/lib/styleClasses"
import { FindingTopicRow } from "./FindingTopicRow"
import { TopicByline } from "./TopicByline"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"
import type { TopicResourceInfoTopic } from "./TopicResourceInfo"

/**
 * A topic finding's link preview, the Topic finding note in a scroll box, the sender's private annotation, the Skill of
 * the finding's package, its topic linked with its image and byline, and its stats.
 * An embedded host's frame reaches no api of its own, so it shows no link preview.
 */
export function TopicFindingDetails({
	resource,
	topic,
	isSignedIn = false,
	personalAnnotation,
	podcastEpisode,
}: {
	resource: TopicFinding
	topic: TopicResourceInfoTopic
	isSignedIn?: boolean
	// the sender's private annotation on this finding, only ever in an MCP view
	personalAnnotation?: string
	// the topic's latest podcast episode, whose play button follows the topic's name
	podcastEpisode?: PodcastEpisode | null
}) {
	// the embedded host has no audio player
	const isInHost = useContext(LinkOpenerContext) !== null
	return (
		<>
			{/* the linked page's link preview card, right above the Topic finding note */}
			{!isInHost && <FindingLinkPreview key={resource.findingId} findingId={resource.findingId} />}

			{/* the AI explanation of why this resource is relevant, in a scroll box so a long note stays contained */}
			<div className="mb-1 flex items-center gap-1">
				<span className={SECTION_LABEL_CLASS}>{TOPIC_NOTE_LABEL}</span>
				{!isInHost && <TopicFindingNotePlayback topicId={topic.id} topicFinding={resource} isSignedIn={isSignedIn} />}
			</div>
			<ScrollBox copyMarkdown={toNotesMarkdown(toTopicFindingNoteMarkdownOptions(topic, resource))}>
				<p>{resource.relevanceExplanation || EMPTY_TOPIC_FINDING_NOTE}</p>
			</ScrollBox>
			{/* the sender's private annotation, which no other caller's result holds */}
			{personalAnnotation && (
				<>
					<div className={cn(SECTION_LABEL_CLASS, "mt-3 mb-1")}>Your private note</div>
					<p className="text-sm">{personalAnnotation}</p>
				</>
			)}
			{/* the Skill of the finding's package, then the topic the finding belongs to, each over a divider */}
			{resource.skill && <FindingSkillSection skill={resource.skill} isPlayable={!isInHost} />}
			<FindingTopicSection
				topic={topic}
				podcastEpisode={podcastEpisode ?? null}
				findingId={resource.findingId}
				isReadable={!isInHost}
			/>
			{/* when the resource was fetched and how many times it was opened */}
			<TopicFindingStats fetchedAt={resource.fetchedAt} viewCount={resource.viewCount} />
		</>
	)
}

// subscribe only while this popup is open
function TopicFindingNotePlayback({
	topicId,
	topicFinding,
	isSignedIn,
}: {
	topicId: string
	topicFinding: TopicFinding
	isSignedIn: boolean
}) {
	const topicFindingNotePlayback = useTopicFindingNotePlayback(topicId, topicFinding, isSignedIn)
	return topicFindingNotePlayback && <SpeechPlaybackButton {...topicFindingNotePlayback} />
}

// the classes of a section over a divider, for the finding's Skill and for the finding's topic
const FINDING_TOPIC_SECTION_CLASS = "border-separator-strong border-b border-dashed pt-3 pb-3"

// the Skill of the finding's package, with the play button of the Skill's latest podcast episode and the button of the
// Skill's latest film. an embedded host shows no button
function FindingSkillSection({ skill, isPlayable: hasPlayButtons }: { skill: FindingSkill; isPlayable: boolean }) {
	return (
		<InfoSection className={FINDING_TOPIC_SECTION_CLASS} label={toTopicKindDefinition(skill).topicKindLabel}>
			<FindingTopicRow
				topic={skill}
				image={skill.image}
				podcastEpisode={hasPlayButtons ? skill.latestPodcastEpisode : null}
				topicVideoPodcastEpisode={hasPlayButtons ? skill.latestTopicVideoPodcastEpisode : null}
			/>
		</InfoSection>
	)
}

// the finding's topic over a divider. an embedded host shows the fields the caller passed, and a page reads the byline
// and image if the caller lacks them
function FindingTopicSection({
	isReadable,
	...playableTopicRowProps
}: Omit<PlayableTopicRowProps, "findingTopic"> & { isReadable: boolean }) {
	return (
		<InfoSection className={FINDING_TOPIC_SECTION_CLASS} label="Topic">
			{isReadable ? (
				<LoadedTopicRow {...playableTopicRowProps} />
			) : (
				<PlayableTopicRow
					{...playableTopicRowProps}
					findingTopic={{
						owner: playableTopicRowProps.topic.owner ?? null,
						teamLink: playableTopicRowProps.topic.teamLink ?? null,
						image: playableTopicRowProps.topic.image ?? null,
					}}
				/>
			)}
		</InfoSection>
	)
}

// the topic's row once its byline and image are known, with the loading line in its place until the read lands
function LoadedTopicRow(props: Omit<PlayableTopicRowProps, "findingTopic">) {
	const { findingTopic, isLoading } = useFindingTopic({ topicId: props.topic.id, knownFields: props.topic })
	return isLoading ? (
		<CoffeeLoading className="min-h-12 text-sm" />
	) : (
		<PlayableTopicRow {...props} findingTopic={findingTopic} />
	)
}

// the topic, the latest podcast episode, the finding whose chapter the play button starts, and the byline and image
type PlayableTopicRowProps = {
	topic: TopicResourceInfoTopic
	podcastEpisode: PodcastEpisode | null
	findingId: string
	findingTopic: FindingTopicFields | null
}

// the topic's row. the play button starts the finding's chapter, or the whole podcast episode if no chapter narrates
// the finding
function PlayableTopicRow({ topic, podcastEpisode, findingId, findingTopic }: PlayableTopicRowProps) {
	return (
		<FindingTopicRow
			topic={topic}
			image={findingTopic?.image ?? null}
			podcastEpisode={podcastEpisode}
			onPlay={podcastEpisode ? () => togglePodcastEpisodeFindingPlayback(podcastEpisode, findingId) : undefined}
			byline={findingTopic && <TopicByline topic={findingTopic} className="text-xs" />}
		/>
	)
}

/**
 * A topic finding's fetch day on the left and how many times it was opened on the right, in one row.
 */
export function TopicFindingStats({ fetchedAt, viewCount }: { fetchedAt: string; viewCount: number }) {
	return (
		<div className="mt-3 flex justify-between gap-4">
			<InfoSection className="py-0" label="Fetched">
				{toDateLabel(fetchedAt)}
			</InfoSection>
			<InfoSection className="py-0 text-right" label="Views">
				{viewCount.toLocaleString()}
			</InfoSection>
		</div>
	)
}

// the linked page's link preview card, fetched when the note popover opens
function FindingLinkPreview({ findingId }: { findingId: string }) {
	const { linkPreview, isLoading } = useFindingLinkPreview(findingId)

	// the loading card until the fetch settles, then the card if the page offers one
	if (isLoading) {
		return <LinkPreviewLoading />
	}
	if (!linkPreview) {
		return null
	}
	return (
		<div className="mb-3">
			<LinkPreviewCard linkPreview={linkPreview} className="max-w-full" isUserContent />
		</div>
	)
}
