import {
	type PodcastEpisodeBylineTopic,
	PodcastEpisodeByline as SharedPodcastEpisodeByline,
} from "@carlnotes/core/components/PodcastEpisodeByline"
import { AnchorLink } from "@/components/common/AnchorLink"
import { TopicByline } from "@/components/topic/TopicByline"

function TopicOwnerCredit(props: { topic: PodcastEpisodeBylineTopic; label: string }) {
	return <TopicByline {...props} className="text-sm" />
}
function TopicLink({ prefix, href, name }: { prefix: string; href: string; name: string }) {
	return (
		<span>
			{prefix}
			<AnchorLink href={href} className="sentence-link">
				{name}
			</AnchorLink>
		</span>
	)
}

/** Adapts the shared recording credit to the episode page and film dialog. */
export function PodcastEpisodeByline({ topic }: { topic: PodcastEpisodeBylineTopic }) {
	return (
		<span className="text-muted-foreground inline-flex flex-wrap items-center gap-x-1 text-sm">
			<SharedPodcastEpisodeByline topic={topic} TopicOwnerCredit={TopicOwnerCredit} TopicLink={TopicLink} />
		</span>
	)
}
