import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TransferPageResponse } from "@carlnotes/contracts/topicTransfers"
import { toInspectionKindName } from "@carlnotes/core/lib/topicTransfer"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Button } from "@/components/primitives/button"

/**
 * A link to each offered Inspection that the reader owns.
 */
export function OwnInspectionLinks({ ownTopics }: Pick<TransferPageResponse, "ownTopics">) {
	return (
		<div className="flex flex-wrap justify-center gap-2">
			{ownTopics.map(({ topicId, topicName, inspectionKind }) => (
				<Button key={topicId} asChild variant="outline">
					<AnchorLink href={toTopicPath({ id: topicId, name: topicName })}>
						{toInspectionKindName(inspectionKind)}
					</AnchorLink>
				</Button>
			))}
		</div>
	)
}
