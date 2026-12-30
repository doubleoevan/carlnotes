import {
	SkillTopicSection as SharedSkillTopicSection,
	type SkillTopicElements,
	type SkillTopicSectionProps,
} from "@carlnotes/core/components/SkillTopicSection"
import { CpuAi, ExternalLink } from "lucide-react-native"
import { useWindowDimensions, View } from "react-native"
import { copyText } from "@/clipboard"
import { AnchorLink } from "@/components/common/AnchorLink"
import { ReadingCard } from "@/components/common/ReadingCard"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { toTypeRoleStyle } from "@/typeRoleStyles"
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
		<View>
			<View className="flex-row items-center justify-between gap-3 py-2">
				<View className="flex-row items-center gap-2">
					<Icon as={CpuAi} className="size-5 text-foreground" accessible={false} />
					<Text accessibilityRole="header" style={toTypeRoleStyle("sectionTitle")}>
						{title}
					</Text>
				</View>
				{action}
			</View>
			{children}
		</View>
	),
	CopyButton,
	PackageHeading: ({ packageName, children, href, onPress }) => (
		<View className="flex-row items-center justify-between gap-3">
			<Text accessibilityRole="header" className="shrink text-lg font-bold">
				{packageName}
			</Text>
			<AnchorLink
				onPress={onPress}
				href={href as `https://${string}`}
				accessibilityLabel={children}
				hitSlop={14}
				className="flex-row shrink-0 items-center gap-1"
			>
				<Text className="text-sm text-link">{children}</Text>
				<Icon as={ExternalLink} className="size-3 text-link" accessible={false} />
			</AnchorLink>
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
