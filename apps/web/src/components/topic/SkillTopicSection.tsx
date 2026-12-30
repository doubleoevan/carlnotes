import {
	SkillTopicSection as SharedSkillTopicSection,
	type SkillTopicElements,
	type SkillTopicSectionProps,
} from "@carlnotes/core/components/SkillTopicSection"
import { cn } from "@carlnotes/nightshift/classNames"
import { CpuAi, ExternalLink } from "lucide-react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ReadingCard } from "@/components/common/ReadingCard"
import { Button } from "@/components/primitives/button"
import {
	HIGHLIGHTED_PAGE_BUTTON_CLASS,
	SCRIPTED_HIDDEN_CLASS,
	SCRIPTED_ONLY_CLASS,
	STANDALONE_LINE_LINK_CLASS,
} from "@/lib/styleClasses"
import { copyToClipboard } from "@/lib/utils"
import { SafeNoteText } from "./TopicScanRecap"

/**
 * Show the published Skill beside the other Topic sections with a responsive install action.
 */
export function SkillTopicSection({ topic }: SkillTopicSectionProps) {
	return <SharedSkillTopicSection topic={topic} elements={SKILL_ELEMENTS} />
}

const SKILL_ELEMENTS: SkillTopicElements = {
	Card: ReadingCard,
	Section: ({ title, action, children }) => (
		<section aria-label={title}>
			<div className="flex items-center justify-between gap-3 py-2">
				<h2 className="font-display flex items-center gap-2 text-xl">
					<CpuAi aria-hidden="true" className="size-5" />
					{title}
				</h2>
				{action}
			</div>
			{children}
		</section>
	),
	CopyButton: ({ installCommand, label, shortLabel, onPress }) => (
		<>
			<Button
				type="button"
				title={installCommand}
				aria-label={label}
				aria-live="polite"
				className={cn(HIGHLIGHTED_PAGE_BUTTON_CLASS, SCRIPTED_ONLY_CLASS)}
				onClick={onPress}
			>
				<span className="sm:hidden">{shortLabel}</span>
				<span className="max-sm:hidden">{label}</span>
			</Button>
			<code className={cn(SCRIPTED_HIDDEN_CLASS, "min-w-0 break-all text-sm")}>{installCommand}</code>
		</>
	),
	PackageHeading: ({ packageName, href, children, onPress }) => (
		<div className="flex items-center justify-between gap-3">
			<h3 className="min-w-0 text-lg font-bold wrap-anywhere">{packageName}</h3>
			<AnchorLink
				onClick={onPress}
				className={cn(STANDALONE_LINE_LINK_CLASS, "inline-flex shrink-0 items-center gap-1")}
				href={href}
			>
				{children}
				<ExternalLink aria-hidden="true" className="size-3 shrink-0" />
			</AnchorLink>
		</div>
	),
	Markdown: (props) => (
		<div className="wrap-anywhere">
			<SafeNoteText {...props} variant="article" />
		</div>
	),
	copyToClipboard,
}
