import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TopicDetails } from "@carlnotes/contracts/topics"
import type { ComponentType } from "react"

export type PodcastEpisodeBylineTopic = Pick<TopicDetails, "id" | "name" | "owner" | "teamLink">

/** The recording credit used in the episode header and the recent updates video. */
export function PodcastEpisodeByline({
	topic,
	TopicOwnerCredit,
	TopicLink,
}: {
	topic: PodcastEpisodeBylineTopic
	TopicOwnerCredit: ComponentType<{ topic: PodcastEpisodeBylineTopic; label: string }>
	TopicLink: ComponentType<{ prefix: string; href: string; name: string }>
}) {
	return (
		<>
			<TopicOwnerCredit topic={topic} label="Recorded by" />
			<TopicLink
				prefix={topic.teamLink || topic.owner ? "for " : "Coffee Break podcast for "}
				href={toTopicPath(topic)}
				name={topic.name}
			/>
		</>
	)
}
