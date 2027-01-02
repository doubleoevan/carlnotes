import {
	SkillTopicSection as SharedSkillTopicSection,
	type SkillTopicElements,
	type SkillTopicSectionProps,
} from "@carlnotes/core/components/SkillTopicSection"
import { CpuAi } from "lucide-react-native"
import { useWindowDimensions, View } from "react-native"
import { copyText } from "@/clipboard"
import { LaunchLink } from "@/components/common/LaunchLink"
import { ReadingCard } from "@/components/common/ReadingCard"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { CollapsibleSection } from "./CollapsibleSection"
import { SafeNoteText } from "./TopicScanRecap"

/**
 * Show the published Skill beside the other Topic sections with a responsive install action.
 */
export function SkillTopicSection({ topic }: SkillTopicSectionProps) {
	return <SharedSkillTopicSection topic={topic} elements={SKILL_ELEMENTS} />
}

const SKILL_ELEMENTS: SkillTopicElements = {
	GuideDescription: ({ children }) => <Text className="mb-2 text-sm">{children}</Text>,
	Card: ReadingCard,
	Section: ({ title, action, children }) => (
		<CollapsibleSection
			title={title}
			titleNote={<Icon as={CpuAi} className="size-5 text-foreground" accessible={false} />}
			titleAside={action}
			hasClosedDivider
			isContentKept
		>
			{children}
		</CollapsibleSection>
	),
	CopyButton,
	PackageHeading: ({ packageName, children, href, onPress }) => (
		<View className="flex-row items-center justify-between gap-3">
			<Text accessibilityRole="header" className="shrink text-lg font-bold">
				{packageName}
			</Text>
			<LaunchLink label={children} href={href} onPress={onPress} className="self-center" />
		</View>
	),
	Markdown: (props) => <SafeNoteText {...props} variant="article" />,
	copyToClipboard: copyText,
}

// Match the web's small-screen breakpoint while keeping the full action accessible.
function CopyButton({ label, shortLabel, onPress }: React.ComponentProps<SkillTopicElements["CopyButton"]>) {
	const isNarrow = useWindowDimensions().width < 640
	return (
		<Button accessibilityLabel={label} className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onPress={onPress}>
			<Text>{isNarrow ? shortLabel : label}</Text>
		</Button>
	)
}
