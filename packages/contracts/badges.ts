// Each part has the response shape of the route released clients still use.
import { z } from "zod"
import { chatMentionCountResponse } from "./chat"
import { unseenCommentMentionsResponse } from "./commentMentions"
import { noteBadgesResponse } from "./notes"
import { adminReportCountResponse } from "./reports"
import { topicInviteBadgesResponse } from "./routeShapes"
import { transferNotice } from "./topicTransfers"

export const badgesResponse = z.object({
	chat: chatMentionCountResponse,
	topicInvites: topicInviteBadgesResponse,
	topicInviteCount: z.number().int().nonnegative().optional(),
	notes: noteBadgesResponse,
	mentions: unseenCommentMentionsResponse,
	reports: adminReportCountResponse.optional(),
	// the Transfer Offers that Activity lists. absent from an api older than the field
	transferNotices: z.array(transferNotice).optional(),
})
export type BadgesResponse = z.infer<typeof badgesResponse>
