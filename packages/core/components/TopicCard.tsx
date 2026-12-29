// a topic as a card: its image over its name, byline, tags, and reaction count, all one link to its page. the count
// sits at the right of the card's last row
import type { TopicCard as TopicCardFields } from "@carlnotes/contracts/home"
import { cardClasses } from "@carlnotes/nightshift/components/card"
import type { ComponentType } from "react"
import type { CardElements } from "./cardElements"

// the platform's elements over the shared card elements: the name, the byline, and a tag. the name takes the topic's
// path like the card, so the browser stretches the name's link over the card, which keeps the byline's own links
// valid html
export type TopicCardElements = CardElements & {
	Name: ComponentType<{ path: string; label: string; onOpen?: () => void; children: string }>
	Byline: ComponentType<{ topic: Pick<TopicCardFields, "owner" | "teamLink"> }>
	Tag: ComponentType<{ children: string }>
}

// the topic and what opening the card reports
export type TopicCardProps = { topic: TopicCardFields; priority?: boolean; onOpen?: () => void }

/**
 * Draws the topic's image, byline and saved tags as one card.
 */
export function TopicCard({
	topic,
	priority,
	onOpen,
	elements: { Card, Image, Name, Byline, Tag, Reactions, Row },
}: TopicCardProps & { elements: TopicCardElements }) {
	// Without saved tags, the reaction count sits beside the byline.
	const title = topic.packageSkill ? `Skill · ${topic.name}` : topic.name
	const hasTags = topic.tags.length > 0
	const reactions = topic.reactionCount > 0 ? <Reactions count={topic.reactionCount} /> : null
	return (
		<Card path={topic.path} label={`Open ${title}`} className={cardClasses.root} onOpen={onOpen}>
			<Image
				packageSkill={topic.packageSkill}
				inspectionKind={topic.inspectionKind}
				priority={priority}
				image={topic.image}
				name={topic.name}
			/>
			<Row className={cardClasses.body}>
				<Row className="gap-1">
					<Name path={topic.path} label={`Open ${title}`} onOpen={onOpen}>
						{topic.name}
					</Name>
					{/* the byline, with the reaction count at its right for a topic with no tag */}
					<Row className="flex-row items-center gap-2">
						<Row className="min-w-0 flex-1">
							<Byline topic={topic} />
						</Row>
						{!hasTags && reactions}
					</Row>
				</Row>
				{/* the tags and the reaction count share the last line */}
				{hasTags && (
					<Row className="flex-row flex-wrap items-center gap-1">
						{topic.tags.map((tag) => (
							<Tag key={tag}>{tag}</Tag>
						))}
						{reactions}
					</Row>
				)}
			</Row>
		</Card>
	)
}
