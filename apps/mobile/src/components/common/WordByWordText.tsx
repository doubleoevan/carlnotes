import { WordByWordText as SharedWordByWordText } from "@carlnotes/core/components/WordByWordText"
import { Text } from "react-native"
import { useIsReduceMotionEnabled } from "@/hooks/useIsReduceMotionEnabled"

function PendingText({ children }: { children: string }) {
	return <Text style={{ color: "transparent" }}>{children}</Text>
}

/** Uses the same motion preference as a streamed chat reply. */
export function WordByWordText({ children }: { children: string }) {
	const reduceMotion = useIsReduceMotionEnabled()
	return reduceMotion ? children : <SharedWordByWordText text={children} PendingText={PendingText} />
}
