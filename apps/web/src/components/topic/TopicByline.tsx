// a topic's byline: the team or the owner of the topic
import { type TopicKindFields, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicFeed, TopicResponse } from "@carlnotes/contracts/topics"
import { cn } from "@carlnotes/nightshift/classNames"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { TeamLink } from "@/components/team/TeamLink"

// the team and the owner that a topic's byline chooses between, its kind, and the words before the name
type TopicBylineProps = {
	topic: Pick<TopicFeed, "teamLink" | "owner"> & Partial<Pick<TopicResponse, "inspectionRepository">> & TopicKindFields
	label?: string
	className?: string
}

/**
 * A topic's byline, which names the team for anyone who can open the team's page and the topic's owner otherwise. An
 * inspection Topic's reads "Inspection by", and any other Topic's "Brewed by".
 */
export function TopicByline({ topic, label = toTopicKindDefinition(topic).bylineLabel, className }: TopicBylineProps) {
	// align inspection credits with the GitHub icon and repository name
	const hasRepositoryLine = Boolean(topic.inspectionRepository)
	const avatarClassName = hasRepositoryLine ? "size-[18px]" : undefined
	const linkClassName = cn(hasRepositoryLine && "gap-1.5", className)

	// name the team if there is a team link, and the owner otherwise
	if (topic.teamLink) {
		return <TeamLink team={topic.teamLink} label={label} avatarClassName={avatarClassName} className={linkClassName} />
	}
	return topic.owner ? (
		<UserProfileLink user={topic.owner} label={label} avatarClassName={avatarClassName} className={linkClassName} />
	) : null
}
