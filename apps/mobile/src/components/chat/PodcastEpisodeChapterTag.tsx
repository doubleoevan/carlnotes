import {
	type PodcastEpisodeChapterTagElements,
	type PodcastEpisodeChapterTagProps,
	PodcastEpisodeChapterTag as SharedPodcastEpisodeChapterTag,
} from "@carlnotes/core/components/PodcastEpisodeChapterTag"
import { cn } from "@carlnotes/nightshift/classNames"
import { Mic } from "lucide-react-native"
import { Pressable } from "react-native"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"

/**
 * Adapts the shared chat chapter tag to the app's accessible touch target.
 */
export function PodcastEpisodeChapterTag(props: PodcastEpisodeChapterTagProps) {
	return <SharedPodcastEpisodeChapterTag {...props} elements={elements} />
}

// retain the question's width and expose the complete title to assistive technology
const elements: PodcastEpisodeChapterTagElements = {
	Button: ({ children, label, onPress, className }) => (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			onPress={onPress}
			className={cn(className, "mt-2 min-h-12 min-w-12 flex-row active:opacity-75 sm:min-h-12")}
		>
			{children}
		</Pressable>
	),
	Icon: () => <Icon as={Mic} className="size-3.5 shrink-0 text-muted-foreground" />,
	Label: ({ children }) => (
		<Text numberOfLines={1} className="shrink text-xs text-muted-foreground">
			{children}
		</Text>
	),
}
