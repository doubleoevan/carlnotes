import { authClient } from "@carlnotes/client/authClient"
import { fetchAddableTopics } from "@carlnotes/client/topicClient"
import type { TopicOption } from "@carlnotes/core/lib/teamFields"
import { type UseQueryResult, useQuery } from "@tanstack/react-query"

/**
 * Keep the Team picker and editor on the same account's list, including failures and retries.
 */
export function useAddableTopics(teamId?: string, isEnabled = true): UseQueryResult<TopicOption[]> {
	// Only a successful empty list can skip the picker and open New Topic.
	const { data: session } = authClient().useSession()
	return useQuery({
		queryKey: ["addable-topics", session?.user.id, teamId],
		queryFn: () => fetchAddableTopics(teamId, { throwOnError: true }),
		enabled: isEnabled && Boolean(session?.user.id),
	})
}
