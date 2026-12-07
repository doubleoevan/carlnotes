import { sendDeleteTopic } from "@carlnotes/client/topicClient"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toDeleteTopicCopy, toDeleteTopicLine } from "@carlnotes/core/lib/topicScanPages"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/common/pageDialogs"

/**
 * The Delete Topic confirmation dialog, which names an inspection Topic an inspection
 */
export function DeleteTopicDialog({
	topic,
	onClose,
	onTopicDeleted,
}: {
	topic: TopicResponse
	onClose: () => void
	onTopicDeleted: () => Promise<void>
}) {
	const queries = useQueryClient()
	const deleteTopicCopy = toDeleteTopicCopy(topic)
	// delete the topic, then let the parent refresh the feed and navigate home. a failed delete keeps the dialog open
	// and says so in a toast
	const handleDelete = async (): Promise<void> => {
		try {
			await sendDeleteTopic(topic.id)
		} catch (error) {
			console.error("topic delete failed", error)
			toast.error(deleteTopicCopy.failedLine)
			return
		}
		await queries.invalidateQueries({ queryKey: ["home"] })
		await onTopicDeleted()
	}
	return (
		<ConfirmDialog
			title={deleteTopicCopy.title}
			confirmLabel={deleteTopicCopy.actionLabel}
			cancelLabel="Keep it"
			onConfirm={handleDelete}
			onClose={onClose}
		>
			{toDeleteTopicLine(topic)}
		</ConfirmDialog>
	)
}
