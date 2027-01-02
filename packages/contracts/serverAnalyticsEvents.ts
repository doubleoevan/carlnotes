// a social target's kind as an event names it, and the kinds of thing a social flag names
export type CommentEventTarget = "finding" | "podcast_episode" | "topic" | "topic_post"
export type SocialEventTarget = CommentEventTarget | "hot_take"
export type SocialEventFlagSubject = SocialEventTarget | "profile"

type SharedServerEvent =
	| "account_close_requested"
	| "attachment_processed"
	| "billing_webhook_processed"
	| "chat_speech_requested"
	| "email_change_requested"
	| "email_delivery"

	// track inspections and the requests that start or stop them
	| "episode_video_rendered"
	| "finding_view_recorded"
	| "github_app_webhook_processed"
	| "inspection_repository_checked"
	| "inspection_requested"
	| "inspection_stop_requested"

	// count preview, media and account requests
	| "link_preview_requested"
	| "media_requested"
	| "news_requested"
	| "password_reset_requested"
	| "personal_sources_email_finished"
	| "personal_sources_email_received"

	// record feed requests and delivery results
	| "podcast_feed_requested"
	| "push_receipt_checked"
	| "recent_updates_video_requested"
	| "release_webhook_processed"
	| "scan_email_failed"
	| "scan_email_sent"

	// distinguish image and widget rendering from signup checks
	| "signup_gate_checked"
	| "topic_image_render_requested"
	| "topic_image_rendered"
	| "topic_post_image_requested"
	| "topic_post_summary_requested"
	| "topic_widget_rendered"

	// count recap requests
	| "updates_recap_requested"

type UserOrBotEvent =
	| "account_close_failed"
	| "attachment_processing_failed"
	| "avatar_decode_failed"
	| "chat_mention_push_finished"
	| "dashboard_snapshots_finished"
	| "episode_recorded"

	// track recording, installation and inspection outcomes
	| "episode_recording_failed"
	| "episode_video_rebuild_failed"
	| "github_app_connection_started"
	| "inspection_episode_recorded"
	| "inspection_episode_recording_failed"
	| "inspection_failed"

	// record inspection state and completed requests
	| "inspection_started"
	| "inspection_stopped"
	| "inspection_succeeded"
	| "mcp_request_completed"
	| "personal_sources_summary_finished"
	| "platform_dashboard_finished"

	// track delivery, release and scan notifications
	| "push_delivery_failed"
	| "push_sent"
	| "recent_updates_video_recorded"
	| "recent_updates_video_recording_failed"
	| "release_job_finished"
	| "scan_push_finished"

	// record scheduled work and image processing
	| "scheduled_job_finished"
	| "source_screened"
	| "source_screening_failed"
	| "sweep_stage_finished"
	| "topic_image_backfill_finished"
	| "topic_image_render_failed"

	// include memory extraction and discussion publication
	| "topic_memories_backfill_finished"
	| "topic_memories_extracted"
	| "topic_memories_extraction_failed"
	| "topic_post_discussion_failed"
	| "topic_post_discussion_recorded"
	| "topic_post_publication_finished"

	// record workflow completions and backfills
	| "topic_post_summary_finished"
	| "topic_video_backfill_finished"
	| "workflow_finished"

type UserOrVisitorEvent =
	| "admin_section_read"
	| "attachment_downloaded"
	| "email_verified"
	| "feed_served"
	| "fix_prompt_read"
	| "inspection_badge_served"

	// record inspection, journal and notification reads
	| "inspection_results_read"
	| "inspection_selection_loaded"
	| "journal_read"
	| "mcp_view_served"
	| "note_read"
	| "notifications_email_changed"

	// distinguish account recovery from page and search activity
	| "oauth_operation_completed"
	| "password_reset_completed"
	| "personal_sources_read"
	| "profile_view_counted"
	| "recent_updates_video_read"
	| "search_run"

	// count eligible page, post and link visits
	| "team_view_counted"
	| "topic_post_body_image_uploaded"
	| "topic_post_link_clicked"
	| "topic_post_viewed"
	| "topic_view_counted"
	| "topic_widget_script_served"

export type UserAnalyticsEvent =
	| SharedServerEvent
	| UserOrBotEvent
	| UserOrVisitorEvent

	// track changes to the account and its attachments
	| "account_updated"
	| "admin_block_changed"
	| "admin_plan_changed"
	| "attachment_context_changed"
	| "attachment_deleted"
	| "avatar_changed"

	// include billing and chat changes
	| "billing_portal_opened"
	| "billing_repositories_changed"
	| "chat_attachment_added"
	| "chat_attachment_deleted"
	| "chat_cleared"
	| "content_flag_removed"

	// record episode edits and finding actions
	| "episode_chapter_rated"
	| "episode_home_order_changed"
	| "episode_removed"
	| "episode_updated"
	| "finding_rating_cleared"
	| "fix_prompt_recommendation_changed"

	// track repository setup and inspection preparation
	| "github_app_connected"
	| "github_app_setup_completed"
	| "home_order_changed"
	| "inspection_estimate_prepared"
	| "inspection_field_note_rated"
	| "inspection_finding_dismissed"

	// record finding decisions and inspection settings
	| "inspection_finding_marked_fixed"
	| "inspection_finding_rated"
	| "inspection_finding_restored"
	| "inspection_models_changed"
	| "inspection_modules_changed"
	| "inspection_provider_changed"

	// include invite access and saved content
	| "invite_access_changed"
	| "link_topic_post_created"
	| "minimum_app_version_changed"
	| "note_body_saved"
	| "note_comment_deleted"
	| "note_deleted"

	// record password, import and notification changes
	| "note_updated"
	| "password_changed"
	| "personal_sources_imported"
	| "push_device_registered"
	| "push_device_unregistered"
	| "push_preferences_changed"

	// track media, moderation and room attachments
	| "recent_updates_video_part_played"
	| "report_resolved"
	| "repository_memory_rated"
	| "room_attachment_added"
	| "room_attachment_deleted"
	| "room_cleared"

	// record chat, session and spending changes
	| "room_connected"
	| "room_mentions_seen"
	| "room_message_deleted"
	| "signed_out"
	| "social_comment_edited"
	| "spend_controls_changed"

	// include store synchronization and team membership
	| "store_synced"
	| "team_invite_revoked"
	| "team_join_cancelled"
	| "team_member_role_changed"
	| "team_member_visibility_changed"
	| "team_updated"

	// track terms acceptance and topic management
	| "terms_accepted"
	| "topic_home_order_changed"
	| "topic_invite_revoked"
	| "topic_memory_rated"
	| "topic_post_draft_created"
	| "topic_post_home_order_changed"

	// record post saves and account moderation
	| "topic_post_saved"
	| "user_blocked"
	| "user_budget_changed"
	| "user_role_changed"
	| "user_unblocked"
	| "username_changed"

	// record each Transfer Offer and its outcome, without a repository, a name or an address
	| "topic_transfer_offered"
	| "topic_transfer_withdrawn"
	| "topic_transfer_accepted"
	| "topic_transfer_declined"
	| "topic_transfer_refused"

	// include account creation and checkout
	| "voice_transcribed"
	| "signup_completed"
	| "login_completed"
	| "account_deleted"
	| "checkout_started"
	| "subscription_started"

	// track subscription and topic changes
	| "plan_changed"
	| "subscription_canceled"
	| "topic_created"
	| "skill_save_rejected"
	| "skill_entry_retired"
	| "topic_updated"
	| "topic_deleted"
	| "podcast_toggled"

	// count source edits and scan requests
	| "source_added"
	| "source_removed"
	| "attachment_added"
	| "sources_suggested"
	| "scan_requested"
	| "scan_quota_reached"

	// distinguish scan outcomes and invite actions
	| "scan_completed"
	| "scan_stopped"
	| "schedule_change_saved"
	| "schedule_change_undone"
	| "topic_schedule_updated"
	| "scan_calendar_feed_reset"
	| "first_scan_completed"
	| "invite_created"
	| "invite_reused"
	| "invite_accepted"

	// track finding ratings, bookmarks and read state
	| "invite_declined"
	| "finding_rated"
	| "finding_bookmarked"
	| "finding_unbookmarked"
	| "finding_read"
	| "finding_unread"

	// record feedback, follows and email preferences
	| "finding_opened"
	| "finding_feedback_sent"
	| "topic_subscribed"
	| "topic_unsubscribed"
	| "email_digest_toggled"
	| "email_unsubscribed"

	// count listening, feed and film changes
	| "episode_played"
	| "episode_completed"
	| "podcast_feed_added"
	| "podcast_feed_reset"
	| "episode_video_render_failed"
	| "episode_video_rebuilt"

	// include playback placement and chat activity
	| "episode_video_home_order_change"
	| "chat_turn_sent"
	| "chat_budget_reached"
	| "room_message_sent"
	| "spoken_question_sent"
	| "spoken_answer_played"

	// track topic edits and team access
	| "topic_edited"
	| "team_created"
	| "team_deleted"
	| "team_join_requested"
	| "team_join_approved"
	| "team_member_removed"

	// record team topics, notes and moderation
	| "team_topic_added"
	| "team_topic_removed"
	| "note_created"
	| "note_comment_added"
	| "content_flagged"
	| `social_${SocialEventTarget}_react`

	// include reactions and discussion updates
	| `social_${CommentEventTarget}_hot_take`
	| "social_reaction_delete"
	| "social_hot_take_delete"
	| "social_hot_take_share"
	| "social_topic_post_publish"
	| "social_topic_post_edit"

	// track post discussions and flags
	| "social_topic_post_delete"
	| "social_topic_post_image_regenerate"
	| "social_topic_post_image_upload"
	| "social_topic_post_chat"
	| "social_topic_post_discussion_regenerate"
	| `social_${SocialEventFlagSubject}_flag`

	// record mentions and topic image changes
	| "social_profile_order_change"
	| "social_mention_seen"
	| "updates_requested"
	| "topic_image_generate"
	| "topic_image_regenerate"
	| "topic_image_upload"

	// include changes to personal sources
	| "personal_source_entry_received"
	| "personal_source_entry_deleted"
	| "personal_sources_send_rejected"
	| "personal_sources_quota_reached"
	| "personal_sources_email_unfiled"
	| "personal_sources_context_built"

	// track connected agents and their keys
	| "topics_suggested"
	| "personal_sources_nudge_dismissed"
	| "ai_agent_disconnected"
	| "ai_agent_api_key_created"
	| "ai_agent_api_key_revoked"

export type BotAnalyticsEvent =
	| SharedServerEvent
	| UserOrBotEvent

	// count app connections and automated reads
	| "mcp_connected"
	| "mcp_tool_called"
	| "crawler_fetched"
	| "link_unfurled"
	| "feed_fetched"

export type VisitorAnalyticsEvent =
	| SharedServerEvent
	| UserOrVisitorEvent

	// record signup refusals and unregistered senders
	| "signup_gate_rejected"
	| "personal_sources_email_unregistered"
