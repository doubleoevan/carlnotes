import { View } from "react-native"
import { FlashingCount } from "@/components/common/FlashingCount"
import { COUNTS_LINE_CLASS } from "@/sectionClasses"

/**
 * Presents a supplied listener count without owning a polling loop or inventing an unavailable value.
 */
export function PodcastEpisodeCountsLine({ listenerCount }: { listenerCount?: number | null }) {
	return (
		<View className={COUNTS_LINE_CLASS}>
			{listenerCount != null && <FlashingCount label="Listeners" count={listenerCount} />}
		</View>
	)
}
