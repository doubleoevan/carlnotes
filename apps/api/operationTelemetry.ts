// count accepted requests by route and leave conditional writes and views to their commit sites
import type { BotAnalyticsEvent, UserAnalyticsEvent, VisitorAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import { trackBotEvent, trackEvent, trackVisitorEvent } from "@carlnotes/server/analytics"
import { recordOperation } from "@carlnotes/server/monitoring"
import { createMiddleware } from "hono/factory"
import { routePath } from "hono/route"
import { type AppContext, type AppEnv, currentUser, toAnalyticsProperties } from "./currentUser"

import { requestOutcome } from "./requestTracing"

export const acceptedEventByRoute: Readonly<Record<string, UserAnalyticsEvent>> = {
	"DELETE /api/admin/fix-prompt-model-recommendations/:id": "fix_prompt_recommendation_changed",
	"DELETE /api/admin/users/:id": "account_close_requested",
	"DELETE /api/admin/users/:id/block": "admin_block_changed",
	"DELETE /api/attachments/:id": "attachment_deleted",
	"DELETE /api/chat-attachments/:id": "chat_attachment_deleted",
	"DELETE /api/chat/new-topic": "chat_cleared",
	"DELETE /api/episodes/:id": "episode_removed",
	"DELETE /api/flag-content": "content_flag_removed",
	"DELETE /api/notes/:id": "note_deleted",
	"DELETE /api/notes/:id/comments/:commentId": "note_comment_deleted",
	"DELETE /api/teams/:id/chat": "chat_cleared",
	"DELETE /api/teams/:id/invites/:inviteId": "team_invite_revoked",
	"DELETE /api/teams/:id/join-requests/me": "team_join_cancelled",
	"DELETE /api/teams/:id/room/attachments/:attachmentId": "room_attachment_deleted",
	"DELETE /api/teams/:id/room/messages": "room_cleared",
	"DELETE /api/teams/:id/room/messages/:messageId": "room_message_deleted",
	"DELETE /api/topics/:id/chat": "chat_cleared",
	"DELETE /api/topics/:id/invite": "topic_invite_revoked",
	"DELETE /api/topics/:id/room/attachments/:attachmentId": "room_attachment_deleted",
	"DELETE /api/topics/:id/room/messages/:messageId": "room_message_deleted",
	"DELETE /api/topics/:id/rooms/:teamId/messages": "room_cleared",
	"DELETE /api/users/me": "account_close_requested",
	"GET /api/admin/console": "admin_section_read",
	"GET /api/admin/console/accounts": "admin_section_read",
	"GET /api/admin/inspections": "admin_section_read",
	"GET /api/admin/inspections/:id/context": "admin_section_read",
	"GET /api/attachments/:id/download": "attachment_downloaded",
	"GET /api/chat-attachments/:id/download": "attachment_downloaded",
	"GET /api/episodes/:id/audio.mp3": "media_requested",
	"GET /api/episodes/:id/captions.vtt": "media_requested",
	"GET /api/episodes/:id/chapters.json": "media_requested",
	"GET /api/episodes/:id/transcript.html": "media_requested",
	"GET /api/topic-posts/:id/discussion/audio.mp3": "media_requested",
	"GET /api/admin/inspection-calls": "admin_section_read",
	"GET /api/admin/fix-prompt-model-recommendations": "admin_section_read",
	"GET /api/episodes/:id/video.mp4": "media_requested",
	"GET /api/github-app/repositories": "inspection_selection_loaded",
	"GET /api/home/topic-updates": "news_requested",
	"GET /api/news": "news_requested",
	"GET /api/podcast-feeds/:token/episodes/:id/:file": "media_requested",
	"GET /api/profiles/:userId/news": "news_requested",
	"GET /api/profiles/:userId/topic-updates": "news_requested",
	"GET /api/recent-updates-video": "recent_updates_video_read",
	"GET /api/recent-updates-video/media/:id/:part": "recent_updates_video_read",
	"GET /api/teams/:id/room/attachments/:attachmentId/download": "attachment_downloaded",
	"GET /api/teams/:id/room/events": "room_connected",
	"GET /api/teams/:teamId/topic-updates": "news_requested",
	"GET /api/topic-findings/:id/link-preview": "link_preview_requested",
	"GET /api/topic-posts/:id/link-preview": "link_preview_requested",
	"GET /api/topic-updates/recap": "updates_recap_requested",
	"GET /api/topics/:id/fix-prompt": "fix_prompt_read",
	"GET /api/topics/:id/inspection-findings": "inspection_results_read",
	"GET /api/topics/:id/inspection-findings/:findingId": "inspection_results_read",
	"GET /api/topics/:id/inspection-findings/:findingId/fix-prompt": "fix_prompt_read",
	"GET /api/topics/:id/inspection-findings/by-id": "inspection_results_read",
	"GET /api/topics/:id/inspection-journal": "journal_read",
	"GET /api/topics/:id/inspection-report-card": "inspection_results_read",
	"GET /api/topics/:id/journal": "journal_read",
	"GET /api/topics/:id/personal-sources": "personal_sources_read",
	"GET /api/topics/:id/personal-sources/email": "personal_sources_read",
	"GET /api/topics/:id/podcast-feed": "podcast_feed_requested",
	"GET /api/topics/:id/repository/modules": "inspection_selection_loaded",
	"GET /api/topics/:id/room/attachments/:attachmentId/download": "attachment_downloaded",
	"GET /api/topics/:id/rooms/:teamId/events": "room_connected",
	"GET /api/updates/opener": "updates_recap_requested",
	"GET /api/updates/recap": "updates_recap_requested",
	"PATCH /api/attachments/:id/context": "attachment_context_changed",
	"PATCH /api/comments/:id": "social_comment_edited",
	"PATCH /api/episodes/:id": "episode_updated",
	"PATCH /api/home-order": "home_order_changed",
	"PATCH /api/notes/:id": "note_updated",
	"PATCH /api/podcast-episodes/:id/home-order": "episode_home_order_changed",
	"PATCH /api/teams/:id": "team_updated",
	"PATCH /api/topic-posts/:id/home-order": "topic_post_home_order_changed",
	"PATCH /api/topics/:id/home-order": "topic_home_order_changed",
	"POST /api/admin/fix-prompt-model-recommendations": "fix_prompt_recommendation_changed",
	"POST /api/admin/inspection-models": "inspection_models_changed",
	"POST /api/admin/mobile-minimum-versions/:platform": "minimum_app_version_changed",
	"POST /api/admin/reports/:id/resolve": "report_resolved",
	"POST /api/admin/spend-control-settings": "spend_controls_changed",
	"POST /api/admin/users/:id/block": "admin_block_changed",
	"POST /api/admin/users/:id/budget": "user_budget_changed",
	"POST /api/admin/users/:id/plan": "admin_plan_changed",
	"POST /api/admin/users/:id/role": "user_role_changed",
	"POST /api/avatars": "avatar_changed",
	"POST /api/avatars/decode-failures": "avatar_decode_failed",
	"POST /api/billing/portal": "billing_portal_opened",
	"POST /api/billing/store/sync": "store_synced",
	"POST /api/chat/public-topic-speech": "chat_speech_requested",
	"POST /api/chat/speech": "chat_speech_requested",
	"POST /api/chat/transcription": "voice_transcribed",
	"POST /api/episodes/:id/chapters/:position/rating": "episode_chapter_rated",
	"POST /api/episodes/:id/image/regenerate": "topic_image_render_requested",
	"POST /api/episodes/:id/video/image/regenerate": "topic_image_render_requested",
	"POST /api/github-app/connect": "github_app_connection_started",
	"POST /api/inspection-provider": "inspection_provider_changed",
	"POST /api/inspection-topics": "inspection_requested",
	"POST /api/inspection-topics/preview": "inspection_estimate_prepared",
	"POST /api/notes/:id/read": "note_read",
	"POST /api/push-devices": "push_device_registered",
	"POST /api/recent-updates-video": "recent_updates_video_requested",
	"POST /api/recent-updates-video/media/:id/played": "recent_updates_video_part_played",
	"POST /api/signup-gate": "signup_gate_checked",
	"POST /api/signup-gate/app": "signup_gate_checked",
	"POST /api/signup-gate/app-challenge": "signup_gate_checked",
	"POST /api/teams/:id/avatar": "avatar_changed",
	"POST /api/teams/:id/members/:userId/member-visibility": "team_member_visibility_changed",
	"POST /api/teams/:id/members/:userId/role": "team_member_role_changed",
	"POST /api/teams/:id/room/mentions-seen": "room_mentions_seen",
	"POST /api/topic-posts/:id/body-images": "topic_post_body_image_uploaded",
	"POST /api/topic-posts/:id/image/regenerate": "topic_post_image_requested",
	"POST /api/topic-posts/:id/summary/regenerate": "topic_post_summary_requested",
	"POST /api/topic-transfers/:token/estimates": "inspection_estimate_prepared",
	"POST /api/topics/:id/image/regenerate": "topic_image_render_requested",
	"POST /api/topics/:id/inspection-findings/:findingId/rating": "inspection_finding_rated",
	"POST /api/topics/:id/inspections": "inspection_requested",
	"POST /api/topics/:id/repository/estimate": "inspection_estimate_prepared",
	"POST /api/topics/:id/inspections/estimate": "inspection_estimate_prepared",
	"POST /api/topics/:id/inspections/stop": "inspection_stop_requested",
	"POST /api/topics/:id/personal-sources/imports": "personal_sources_imported",
	"POST /api/topics/:id/repository/check": "inspection_repository_checked",
	"POST /api/topics/:id/rooms/:teamId/mentions-seen": "room_mentions_seen",
	"POST /api/topics/:id/topic-posts": "topic_post_draft_created",
	"POST /api/usernames": "username_changed",
	"POST /api/users/me/invite-access": "invite_access_changed",
	"POST /api/webhooks/github": "release_webhook_processed",
	"POST /api/webhooks/resend/inbound": "personal_sources_email_received",
	"POST /api/webhooks/revenuecat": "billing_webhook_processed",
	"POST /api/webhooks/stripe": "billing_webhook_processed",
	"PUT /api/admin/fix-prompt-model-recommendations/:id": "fix_prompt_recommendation_changed",
	"PUT /api/billing/repositories": "billing_repositories_changed",
	"PUT /api/notes/:id/body": "note_body_saved",
	"PUT /api/topic-posts/:id": "topic_post_saved",
	"PUT /api/topics/:id/inspection-journal/:memoryId/feedback": "repository_memory_rated",
	"PUT /api/topics/:id/repository/module-paths": "inspection_modules_changed",
}
const visitorEvents: ReadonlySet<string> = new Set([
	"account_close_requested",
	"admin_section_read",
	"attachment_downloaded",
	"chat_speech_requested",
	"fix_prompt_read",
	"inspection_repository_checked",
	"inspection_requested",
	"inspection_results_read",
	"inspection_selection_loaded",
	"inspection_stop_requested",
	"journal_read",
	"link_preview_requested",
	"media_requested",
	"news_requested",
	"note_read",
	"personal_sources_read",
	"podcast_feed_requested",
	"recent_updates_video_read",
	"recent_updates_video_requested",
	"signup_gate_checked",
	"topic_image_render_requested",
	"topic_post_body_image_uploaded",
	"topic_post_image_requested",
	"topic_post_summary_requested",
	"updates_recap_requested",
])
const webhookEvents: ReadonlySet<string> = new Set([
	"billing_webhook_processed",
	"personal_sources_email_received",
	"release_webhook_processed",
])

export const operationTelemetry = createMiddleware<AppEnv>(async (requestContext, nextHandler) => {
	const requestStartedAtMs = performance.now()
	try {
		await nextHandler()
	} finally {
		// exclude request and response content from metric dimensions
		const requestRoute = routePath(requestContext)
		const routeKey = `${requestContext.req.method} ${requestRoute}`
		const acceptedEvent = acceptedEventByRoute[routeKey]

		// classify only a successful response as accepted
		const responseStatus = requestContext.res.status
		const isMediaRedirect =
			acceptedEvent === "media_requested" && responseStatus === 302 && requestContext.res.headers.has("location")
		const isRequestAccepted =
			!requestContext.error && ((responseStatus >= 200 && responseStatus < 300) || isMediaRedirect)

		// measure all attempts and publish accepted actions once
		if (acceptedEvent) {
			recordOperation(acceptedEvent, requestOutcome(requestContext), performance.now() - requestStartedAtMs)
			if (isRequestAccepted) {
				recordAcceptedRequest(requestContext, acceptedEvent)
			}
		}
	}
})

function recordAcceptedRequest(requestContext: AppContext, acceptedEvent: UserAnalyticsEvent): void {
	const userId = currentUser(requestContext)

	// distinguish provider callbacks from account and visitor actions
	if (webhookEvents.has(acceptedEvent)) {
		trackBotEvent(acceptedEvent as BotAnalyticsEvent, "webhook", { entryPoint: "webhook" })
	} else if (userId) {
		trackEvent(acceptedEvent, userId, toAnalyticsProperties(requestContext))
	} else if (visitorEvents.has(acceptedEvent)) {
		trackVisitorEvent(acceptedEvent as VisitorAnalyticsEvent, { entryPoint: "api" })
	}
}
