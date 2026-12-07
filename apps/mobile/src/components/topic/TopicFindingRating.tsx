import { FINDING_RATING_NOTE_LIMIT } from "@carlnotes/contracts/payloads"
import { FINDING_RATING_COPY } from "@carlnotes/core/components/RatingWithFeedback"
import { useFindingRatingNote } from "@carlnotes/core/hooks/useFindingRatingNote"
import { Text, View } from "react-native"
import { RatingWithFeedback } from "@/components/primitives/rating-with-feedback"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import type { TopicResourceProps } from "./TopicResource"

type TopicFindingRatingProps = Pick<TopicResourceProps, "resource" | "topicFeedHandlers" | "isPending">

/** Saves the Finding's rating and optional note under the rating's title, using the same native field as the Journal. */
export function TopicFindingRating({ resource, topicFeedHandlers, isPending }: TopicFindingRatingProps) {
	const { findingId, rating } = resource
	const { note, setNote, toFeedback } = useFindingRatingNote(findingId, rating)
	return (
		<View className="gap-2">
			{/* the title over the field and the thumbs */}
			<Text style={toTypeRoleStyle("sectionLabel")} className="text-muted-foreground">
				{FINDING_RATING_COPY.title}
			</Text>
			<RatingWithFeedback
				label={FINDING_RATING_COPY.label}
				value={note}
				maxLength={FINDING_RATING_NOTE_LIMIT}
				rating={rating}
				isDisabled={isPending}
				onChange={setNote}
				onRate={(pressed) => {
					const feedback = toFeedback(pressed)
					topicFeedHandlers.rateTopicFinding(findingId, feedback.rating, feedback.note)
				}}
			/>
		</View>
	)
}
