import { readBadgeCache, readBadgeVersion } from "@carlnotes/db/badgeCache"
import { Hono } from "hono"
import { isAdminRole, isAllowed } from "./authorization"
import { countUnseenChatMentions } from "./chat/rooms"
import type { AppEnv } from "./currentUser"
import { loadTopicInviteBadges } from "./invite/receivedInvites"
import { readNoteBadgePage } from "./note/notes"
import { countOpenReports } from "./report/adminReports"
import { loadUnseenCommentMentions } from "./social/commentMentions"
import { loadTransferNotices } from "./topicTransfer/transferNotices"

/** Reads the mention count for the combined poll and the released chat route. */
export function loadChatMentionCount(userId: string, version?: string): Promise<number> {
	return readBadgeCache("chatMentions", userId, () => countUnseenChatMentions(userId), version)
}

// The session determines the owner of all reads. Only the admin permission grants access to the report count.
export const badgesRoute = new Hono<AppEnv>().get("/badges", async (context) => {
	const user = context.get("user")
	if (!user) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// Each legacy response is preserved inside the combined result.
	const admin = isAdminRole(user.role)
	const version = await readBadgeVersion(user.id, admin)
	const [count, topicInvites, badges, commentMentions, transferNotices, openReportCount] = await Promise.all([
		loadChatMentionCount(user.id, version),
		loadTopicInviteBadges(user.id, version),
		readNoteBadgePage(user.id, version),
		loadUnseenCommentMentions(user.id, version),
		loadTransferNotices({ userId: user.id, version }),
		admin
			? readBadgeCache(
					"openReports",
					user.id,
					async () => ((await isAllowed(user.id, "admin:console")) ? countOpenReports() : null),
					version,
				)
			: null,
	])
	context.header("Cache-Control", "private, no-store")
	return context.json({
		chat: { count },
		topicInvites: topicInvites.topicInviteBadges,
		topicInviteCount: topicInvites.totalCount,
		notes: badges,
		mentions: { commentMentions },
		transferNotices,
		...(openReportCount === null ? {} : { reports: { openReportCount } }),
	})
})
