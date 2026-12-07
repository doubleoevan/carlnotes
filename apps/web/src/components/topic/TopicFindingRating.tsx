import { FINDING_RATING_NOTE_LIMIT } from "@carlnotes/contracts/payloads"
import type { Rating } from "@carlnotes/core/components/RatingThumbs"
import { FINDING_RATING_COPY } from "@carlnotes/core/components/RatingWithFeedback"
import { useFindingRatingNote } from "@carlnotes/core/hooks/useFindingRatingNote"
import { RatingWithFeedback } from "@/components/primitives/rating-with-feedback"
import { SECTION_LABEL_CLASS } from "@/lib/styleClasses"

/** Saves the Finding's rating together with the optional words beside the thumbs, under the rating's title. */
export function TopicFindingRating({
	findingId,
	rating,
	onRateTopicFinding,
}: {
	findingId: string
	rating: Rating
	onRateTopicFinding: (rating: Rating, note?: string) => void
}) {
	const { note, setNote, toFeedback } = useFindingRatingNote(findingId, rating)
	return (
		<div>
			{/* the title over the field and the thumbs */}
			<span className={SECTION_LABEL_CLASS}>{FINDING_RATING_COPY.title}</span>
			<div className="mt-2">
				<RatingWithFeedback
					label={FINDING_RATING_COPY.label}
					value={note}
					maxLength={FINDING_RATING_NOTE_LIMIT}
					rating={rating}
					onChange={setNote}
					onRate={(pressed) => {
						const feedback = toFeedback(pressed)
						onRateTopicFinding(feedback.rating, feedback.note)
					}}
				/>
			</div>
		</div>
	)
}
