// Each part has the response shape of the route released clients still use.
import { z } from "zod"
import { chatMentionCountResponse } from "./chat"
import { unseenCommentMentionsResponse } from "./commentMentions"
import { noteBadgesResponse } from "./notes"
import { adminReportCountResponse } from "./reports"
import { topicInviteBadgesResponse } from "./routeShapes"

export const badgesResponse = z.object({
	chat: chatMentionCountResponse,
	topicInvites: topicInviteBadgesResponse,
	notes: noteBadgesResponse,
	mentions: unseenCommentMentionsResponse,
	reports: adminReportCountResponse.optional(),
})
export type BadgesResponse = z.infer<typeof badgesResponse>
