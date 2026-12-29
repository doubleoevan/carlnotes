// what a row of the news says, when it happened, what its play button plays, and the Video button of a row whose
// Podcast Episode has a film

import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { NewsEvent, TopicUpdatesPlace } from "@carlnotes/contracts/topicUpdates"
import type { TopicVideoDialogSurface } from "@carlnotes/contracts/visitAnalytics"
import type { PublishedResultDetailsProps } from "../components/PublishedResultRow"
import { toTimeAgoLabel } from "./chatMessages"
import { toPodcastEpisodeKindLabel } from "./inspectionTopicPage"
import { toScheduleChangeNewsText } from "./scanCalendarCopy"
import { CARL_NAME } from "./socialLabels"

/**
 * Returns a News Event's line. The reactions on the reader's own Comment read as theirs.
 */
export function toNewsEventText(newsEvent: NewsEvent, readerUserId: string | null): string {
	const actorName = newsEvent.actor?.username ?? CARL_NAME
	const topicOrTitle = newsEvent.title ?? newsEvent.topicName
	switch (newsEvent.kind) {
		// a Podcast Episode reads as its title, as its search result does
		case "podcastEpisode":
			return topicOrTitle
		// a Topic Post names who posted it
		case "topicPost":
			return `${actorName} posted ${topicOrTitle}`
		// a Comment's author and first line
		case "comment":
			return `${actorName}: ${newsEvent.text ?? ""}`
		// one reaction names who reacted, and the reactions on one Comment are counted
		case "reaction":
			return newsEvent.reactionCount === null
				? `${actorName} reacted to ${topicOrTitle}`
				: toCommentReactionsText(newsEvent, newsEvent.reactionCount, readerUserId)
		// a Finding reads as its title
		case "finding":
			return topicOrTitle
		// a Schedule Change names who made it, its Topic, and what changed
		case "scheduleChange":
			return toScheduleChangeText(newsEvent)
	}
}

// a Schedule Change's line. a change by a deleted account names no one
function toScheduleChangeText(newsEvent: NewsEvent): string {
	if (!newsEvent.scheduleChange) {
		return newsEvent.topicName
	}
	return toScheduleChangeNewsText({
		actorName: newsEvent.actor?.username ?? "Someone",
		topicName: newsEvent.topicName,
		kind: newsEvent.topicInspectionKind ? "inspection" : "scan",
		scheduleChange: newsEvent.scheduleChange,
	})
}

// the reactions on one Comment, counted, with whose Comment it is
function toCommentReactionsText(newsEvent: NewsEvent, reactionCount: number, readerUserId: string | null): string {
	const { commentAuthor } = newsEvent
	const isOwnComment = commentAuthor !== null && commentAuthor.userId === readerUserId
	const authorName = isOwnComment ? "your" : `${commentAuthor?.username ?? CARL_NAME}'s`
	return `${reactionCount} ${reactionCount === 1 ? "reaction" : "reactions"} on ${authorName} hot take`
}

/**
 * Returns the texts of the line under a News Event's title, which the line separates with dots. A Podcast Episode's are
 * its search result's, which its Topic's link follows: its kind, Inspection for an inspection Topic's, its age, and its
 * listeners. Every other row names its Topic and its age.
 */
export function toNewsEventDetailsTexts(newsEvent: NewsEvent, timeLabel: string): string[] {
	return newsEvent.kind === "podcastEpisode"
		? [
				toPodcastEpisodeKindLabel(newsEvent.topicInspectionKind, newsEvent.topicPackageSkill),
				timeLabel,
				toCountLabel(newsEvent.listenerCount ?? 0, "listener"),
			]
		: [newsEvent.topicName, timeLabel]
}

/**
 * Returns how long ago a News Event happened, as of a time.
 */
export function toNewsEventTimeLabel(newsEvent: NewsEvent, now: number): string {
	return toTimeAgoLabel(new Date(newsEvent.occurredAt).getTime(), now)
}

/**
 * Returns the Podcast Episode a row's play button plays, or null for a row with none. A Podcast Episode's row plays
 * its own, and a Finding's row plays the one whose chapter narrates the Finding.
 */
export function toNewsEventPodcastEpisode(
	newsEvent: Pick<NewsEvent, "kind" | "findingId" | "podcastEpisodeId">,
	podcastEpisodes: PodcastEpisode[],
): PodcastEpisode | null {
	if (newsEvent.kind === "podcastEpisode") {
		return podcastEpisodes.find((podcastEpisode) => podcastEpisode.id === newsEvent.podcastEpisodeId) ?? null
	}
	if (newsEvent.kind !== "finding") {
		return null
	}

	// the Podcast Episode with a chapter that narrates the row's Finding
	const isFindingChapter = (chapter: PodcastEpisode["chapters"][number]): boolean =>
		chapter.findingId === newsEvent.findingId
	const narratingPodcastEpisode = podcastEpisodes.find((podcastEpisode) =>
		podcastEpisode.chapters.some(isFindingChapter),
	)
	return narratingPodcastEpisode ?? null
}

// the section that a row's Video button reports, by where the news shows
const TOPIC_UPDATES_VIDEO_SURFACES: Record<TopicUpdatesPlace, TopicVideoDialogSurface> = {
	home: "home-news",
	profile: "profile-news",
	team: "team-news",
}

/** Presents the published record with the same row data that search supplies. */
export function toPublishedTopicUpdate(
	newsEvent: NewsEvent,
	podcastEpisode: PodcastEpisode | null,
	place: TopicUpdatesPlace,
): PublishedResultDetailsProps | null {
	if (newsEvent.kind !== "podcastEpisode" && newsEvent.kind !== "topicPost") {
		return null
	}
	return {
		kind: newsEvent.kind,
		title: newsEvent.title ?? newsEvent.topicName,
		path: newsEvent.path,
		image: newsEvent.image,
		topic: {
			id: newsEvent.topicId,
			name: newsEvent.topicName,
			inspectionKind: newsEvent.topicInspectionKind,
			packageSkill: newsEvent.topicPackageSkill,
		},
		occurredAt: newsEvent.occurredAt,
		listenerCount: newsEvent.listenerCount,
		podcastEpisode,
		videoSurface: TOPIC_UPDATES_VIDEO_SURFACES[place],
	}
}
