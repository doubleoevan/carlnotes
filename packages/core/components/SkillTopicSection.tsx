import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentType, type ReactNode, useMemo } from "react"
import { useCopyFeedback } from "../hooks/useCopyFeedback"
import { toSkillGuide } from "../lib/skillGuide"
import { visitAction } from "../lib/visitActions"
import type { ReadingCardProps } from "./ReadingCard"

const SKILL_GUIDE_DESCRIPTION =
	"Tested changes in this package, so your coding agent works from the version you have installed."

export type SkillTopicSectionProps = { topic: Pick<TopicResponse, "packageSkill" | "publishedSkill"> }
export type SkillTopicElements = {
	Section: ComponentType<{ title: string; action: ReactNode; children: ReactNode }>
	GuideDescription: ComponentType<{ children: string }>
	Card: ComponentType<ReadingCardProps>
	PackageHeading: ComponentType<{ packageName: string; href: string; onPress: () => void; children: string }>
	CopyButton: ComponentType<{ installCommand: string; label: string; shortLabel: string; onPress: () => void }>
	Markdown: ComponentType<ReturnType<typeof toSkillGuide> & { onOpenLink: () => void }>
	copyToClipboard: (text: string) => Promise<boolean>
}

/**
 * Shows a Skill's guide, with the install command beside the title and the public folder beside the package name.
 * A line above the guide says what the guide is for.
 */
export function SkillTopicSection({
	topic,
	elements: { Section, GuideDescription, Card, PackageHeading, CopyButton, Markdown, copyToClipboard },
}: SkillTopicSectionProps & { elements: SkillTopicElements }) {
	const { packageSkill, publishedSkill } = topic
	const skillGuide = useMemo(
		() => (publishedSkill?.entries.length ? toSkillGuide(publishedSkill) : null),
		[publishedSkill],
	)
	if (!packageSkill || !publishedSkill || !skillGuide) {
		return null
	}

	const packageName =
		packageSkill.registry === "npm" ? packageSkill.name : `${packageSkill.registry}:${packageSkill.name}`

	return (
		<Section
			title="Skill"
			action={
				<CopyInstallCommand
					key={publishedSkill.install}
					installCommand={publishedSkill.install}
					CopyButton={CopyButton}
					copyToClipboard={copyToClipboard}
				/>
			}
		>
			<GuideDescription>{SKILL_GUIDE_DESCRIPTION}</GuideDescription>
			<Card key={publishedSkill.folder}>
				<PackageHeading
					packageName={packageName}
					href={publishedSkill.folder}
					onPress={() => visitAction("visit_skill_action", { action: "folder" })}
				>
					View on GitHub
				</PackageHeading>
				<Markdown {...skillGuide} onOpenLink={() => visitAction("visit_skill_action", { action: "source" })} />
			</Card>
		</Section>
	)
}

// Keep clipboard feedback local so a button press never reparses a long guide.
function CopyInstallCommand({
	installCommand,
	CopyButton,
	copyToClipboard,
}: Pick<SkillTopicElements, "CopyButton" | "copyToClipboard"> & { installCommand: string }) {
	const { copiedLabel, markCopied } = useCopyFeedback()
	const shortLabel = copiedLabel ?? "Copy"
	async function handleCopy() {
		if (await copyToClipboard(installCommand)) {
			markCopied("Copied")
			visitAction("visit_skill_action", { action: "copy" })
		}
	}
	return (
		<CopyButton
			installCommand={installCommand}
			label={`${shortLabel} install command`}
			shortLabel={shortLabel}
			onPress={handleCopy}
		/>
	)
}
