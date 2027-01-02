import type { CommentEventTarget } from "./serverAnalyticsEvents"

export type {
	BotAnalyticsEvent,
	CommentEventTarget,
	SocialEventFlagSubject,
	SocialEventTarget,
	UserAnalyticsEvent,
	VisitorAnalyticsEvent,
} from "./serverAnalyticsEvents"

// the product analytics events: where a server event came from, an event's properties, and the names of the user,
// bot, and visit events that the server records and the browser sends

// where a server event came from
export type AnalyticsEntryPoint = "web" | "mobile" | "mcp" | "api" | "email" | "feed" | "worker" | "webhook"

// an event's properties: short identifiers, numbers, and flags, never content
export type AnalyticsEventProperties = Record<string, string | number | boolean>

// anonymous actions shared by web and mobile
export type VisitAnalyticsEvent =
	| "visit_account_section_opened"
	| "visit_activity_opened"
	| "visit_admin_action"
	| "visit_admin_section_opened"
	| "visit_ai_agent_action"
	| "visit_auth_action"

	// distinguish chat actions from consent, editing and email links
	| "visit_chat_action"
	| "visit_chat_opened"
	| "visit_consent_choice"
	| "visit_editor_action"
	| "visit_explainer_opened"
	| "visit_skill_action"
	| "visit_email_link_opened"

	// record player controls and finding actions
	| "visit_episode_control"
	| "visit_finding_action"

	// distinguish opening a Fix Prompt from copying or exporting it
	| "visit_fix_prompt_copied"
	| "visit_fix_prompt_exported"
	| "visit_fix_prompt_opened"

	// track inspection badge, detail, estimate and filter actions
	| "visit_inspection_badge_clicked"
	| "visit_inspection_badge_copied"
	| "visit_inspection_detail_opened"
	| "visit_inspection_estimate_shown"
	| "visit_inspection_filter_changed"
	| "visit_inspection_skill_opened"
	| "visit_inspection_report_card_viewed"

	// count invite, journal, list, navigation and note actions
	| "visit_invite_opened"
	| "visit_journal_opened"
	| "visit_list_action"
	| "visit_navigation_failed"
	| "visit_note_action"
	| "visit_note_opened"

	// measure interactions with site-wide Specials
	| "visit_platform_dashboard_result_opened"
	| "visit_platform_dashboard_selection_changed"
	| "visit_platform_dashboard_viewed"

	// track profile navigation and push activity
	| "visit_profile_section_selected"
	| "visit_push_disabled"
	| "visit_push_enabled"
	| "visit_push_opened"

	// distinguish opening the recent updates video from playing and completing it
	| "visit_recent_updates_video_completed"
	| "visit_recent_updates_video_opened"
	| "visit_recent_updates_video_played"

	// count history opens, settled searches and share selections
	| "visit_scan_history_opened"
	| "visit_search_result_opened"
	| "visit_search_run"
	| "visit_share_row_selected"

	// track sign-in methods, social actions, sources and store activity
	| "visit_sign_in_method_selected"
	| "visit_sign_up_method_selected"
	| "visit_social_action"
	| "visit_source_action"
	| "visit_store_action"

	// record team navigation and Topic Post actions
	| "visit_team_section_selected"
	| "visit_topic_post_action"
	| "visit_topic_post_discussion_completed"
	| "visit_topic_post_editor_opened"

	// distinguish topic navigation from widget actions and external links
	| "visit_topic_section_selected"
	| "visit_topic_transfer_viewed"
	| "visit_topic_widget_copied"
	| "visit_topic_widget_link_clicked"
	| "visit_topic_widget_subscribe_clicked"
	| "visit_web_link_opened"
	// a topic page view and a listen on it
	| "visit_topic_viewed"
	| "visit_episode_played"
	| "visit_episode_completed"
	// a visitor's clicks: a finding, a call to action, a share, a podcast subscribe, and a video play
	| "visit_finding_clicked"
	| "visit_cta_clicked"
	| "visit_share_clicked"
	| "visit_podcast_subscribe_clicked"
	| "visit_video_played"
	// a film's format switch, the topic video section's toggle, and the Video dialog's opening
	| "visit_episode_format_switched"
	| "visit_episode_video_section_toggled"
	| "visit_episode_video_dialog_opened"
	| `social_${CommentEventTarget}_hot_takes_view`
	// a news list's window chosen, and one of its pages opened, on the home or on a profile
	// a topic post's discussion played
	| "social_topic_post_discussion_play"
	| "social_news_window_change"
	| "social_news_page_open"
	// a suggested reply shown in an empty private chat box, and one accepted into it, by chat, origin, and accept method
	| "chat_suggested_reply_shown"
	| "chat_suggested_reply_accepted"
	// a mention badge's list opened, by the badge's place
	| "social_mention_badge_open"
	// a Dashboard page shown, a chart's item kind, format, or range changed, and a share
	| "social_dashboard_view"
	| "social_dashboard_item_kind_change"
	| "social_dashboard_format_change"
	| "social_dashboard_range_change"
	| "social_dashboard_share"
	// the home page shown, by face, and a home topic, podcast, or post card opened from it
	| "home_view"
	| "home_card_open"
