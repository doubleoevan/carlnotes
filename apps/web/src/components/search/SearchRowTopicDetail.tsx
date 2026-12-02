import { toTopicPath } from "@carlnotes/contracts/seo"
import { AnchorLink } from "@/components/common/AnchorLink"
// the topic a podcast episode, a Topic Post, or a finding is in, linked to its page
export function SearchRowTopicLink({ topic }: { topic: { id: string; name: string } }) {
	return (
		<AnchorLink href={toTopicPath(topic)} className="text-link underline-offset-2 hover:underline">
			{topic.name}
		</AnchorLink>
	)
}

/**
 * The topic a row is in, after a dot. The dot stays with the topic's name if the line wraps, and the margin evens the
 * line's gap with a space.
 */
export function SearchRowTopicDetail({ topic }: { topic: { id: string; name: string } }) {
	return (
		<span className="-ml-0.5">
			· <SearchRowTopicLink topic={topic} />
		</span>
	)
}
