// a Topic's New post: the draft's create, then its page
import { createTopicPostDraft } from "@carlnotes/client/topicPostClient"
import { useState } from "react"
import { TOPIC_POST_LABELS } from "../lib/topicPosts"
import { toTopicPostFailureMessage } from "../lib/topicPostWriteFailures"
import { keepCreatedTopicPost } from "../stores/createdTopicPostStore"

// the Topic the draft is created on, how the app opens the draft's page, and how it shows a failure
type UseNewTopicPostOptions = {
	topicId: string
	openPath: (path: string) => void
	onError: (message: string) => void
}

// whether a create is on its way, and the call that starts one
export type NewTopicPost = { isCreating: boolean; createTopicPost: () => void }

/**
 * Returns a Topic's new Topic Post call, which creates a draft and opens its page, and whether a create is on its way.
 */
export function useNewTopicPost({ topicId, openPath, onError }: UseNewTopicPostOptions): NewTopicPost {
	const [isCreating, setIsCreating] = useState(false)

	// create the draft, then open its page
	const createTopicPost = async (): Promise<void> => {
		setIsCreating(true)
		const topicPostWriteResult = await createTopicPostDraft(topicId)
		setIsCreating(false)

		// keep the created draft for its page and open it
		if (topicPostWriteResult.status === "saved") {
			keepCreatedTopicPost(topicPostWriteResult.topicPost)
			openPath(topicPostWriteResult.topicPost.path)
			return
		}

		// show why the create failed
		onError(toTopicPostFailureMessage(topicPostWriteResult, TOPIC_POST_LABELS.createError))
	}

	// whether a create is on its way, and the call that starts one
	return { isCreating, createTopicPost: () => void createTopicPost() }
}
