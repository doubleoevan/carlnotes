import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ComponentType, ReactNode } from "react"
import { useCopyFeedback } from "../hooks/useCopyFeedback"
import { visitAction } from "../lib/visitActions"

export type SkillTopicElements = {
	Section: ComponentType<{ title: string; value: string; children: ReactNode }>
	Group: ComponentType<{ className: string; children: ReactNode }>
	Text: ComponentType<{ children: string }>
	Link: ComponentType<{ label?: string; href: string; children: string; onPress: () => void }>
	Copy: ComponentType<{ onPress: () => void; children: string }>
	copy: (text: string) => Promise<boolean>
}

/**
 * Keep the install command and evidence together across both apps.
 */
export function SkillTopicSection({
	topic,
	elements: { Section, Group, Text, Link, Copy, copy },
}: {
	topic: TopicResponse
	elements: SkillTopicElements
}) {
	const { copiedLabel, markCopied } = useCopyFeedback()
	const skill = topic.publishedSkill
	if (!topic.packageSkill) {
		return null
	}
	return (
		<Section value="skill" title="Skill">
			<Group className="flex flex-col gap-3">
				<Text>
					{topic.packageSkill.registry === "npm"
						? topic.packageSkill.name
						: `${topic.packageSkill.registry}:${topic.packageSkill.name}`}
				</Text>
				{skill && (
					<>
						<Link href={skill.folder} onPress={() => visitAction("visit_skill_action", { action: "folder" })}>
							View skill on GitHub
						</Link>
						<Text>{skill.install}</Text>
						<Copy
							onPress={() =>
								void copy(skill.install).then((ok) => {
									if (ok) {
										visitAction("visit_skill_action", { action: "copy" })
										markCopied("Copied")
									}
								})
							}
						>
							{copiedLabel ?? "Copy install command"}
						</Copy>
						{skill.entries.map((entry) => (
							<Group key={entry.id} className="flex flex-col gap-1">
								<Text>{`${entry.range} · Checked through ${entry.checkedThrough}`}</Text>
								<Text>{entry.lookFor}</Text>
								<Text>{entry.why}</Text>
								<Text>{entry.fix}</Text>
								<Link
									label={`Source for ${entry.api}`}
									href={entry.source}
									onPress={() => visitAction("visit_skill_action", { action: "source" })}
								>
									Source
								</Link>
							</Group>
						))}
					</>
				)}
			</Group>
		</Section>
	)
}
