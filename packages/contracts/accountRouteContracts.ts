import { inspectionConnectionChange, inspectionConnectionState } from "./inspectionProviders"
import { inspectionRepositoryChoices, repositoryPriorities } from "./inspectionRepositoryChoices"
import { teamSummariesPage } from "./teams"
import { featuredOrderBatch } from "./topicPayloads"
// the account routes the app reaches: activity, the app sign-up gate, billing, profiles and the account, push, and the
// Terms

import { z } from "zod"
import {
	activityInvitesPage,
	activityQuery,
	activityResponse,
	activityScansPage,
	activitySubscriptionsPage,
	activityTableQuery,
} from "./activity"
import { userSearchPage, userSearchQuery } from "./admin"
import type { ApiRouteContract } from "./apiRouteContracts"
import { badgesResponse } from "./badges"
import { inviteAcceptResponse } from "./invites"
import { profilePageQuery, profileTopicCardsQuery } from "./pageReads"
import { tableQuery } from "./pagination"
import {
	inviteAccessPayload,
	inviteDeletePayload,
	notificationsEmailPayload,
	storeCheckoutPayload,
	storeSubscriptionSyncPayload,
	usernamePayload,
} from "./payloads"
import {
	profileRankChoicesPage,
	profileRankChoicesQuery,
	profileResponse,
	profileTopicCardsPage,
	profileTopicsPage,
} from "./profilePage"
import {
	billingWireState,
	profileTeamStatusesQuery,
	profileTeamStatusesResponse,
	profileTeamsQuery,
	profileWithTeamsQuery,
} from "./profiles"
import { pushDeviceDeletePayload, pushDevicePayload, pushPreferencePayload } from "./pushDevices"
import {
	appSignupChallengeResponse,
	idParam,
	multipartFile,
	okResponse,
	topicInviteBadgesQuery,
	topicInviteBadgesResponse,
	userIdParam,
	userIdQuery,
} from "./routeShapes"
import { appSignupProofPayload } from "./signupGate"
import { termsAcceptanceResponse } from "./terms"
import { topicPostCardsPage } from "./topicPosts"

// the entries, in client module order
export const accountRouteContracts: Record<string, ApiRouteContract> = {
	"badgeClient.fetchBadges": { method: "GET", path: "/api/badges", response: badgesResponse },
	// activity
	"activityClient.fetchActivity": {
		method: "GET",
		path: "/api/activity",
		query: activityQuery,
		response: activityResponse,
	},
	"activityClient.fetchActivitySubscriptions": {
		method: "GET",
		path: "/api/activity/subscriptions",
		query: activityTableQuery,
		response: activitySubscriptionsPage,
	},
	"activityClient.fetchActivityInvites": {
		method: "GET",
		path: "/api/activity/invites",
		query: activityTableQuery,
		response: activityInvitesPage,
	},
	"activityClient.fetchTopicMonthScans": {
		method: "GET",
		path: "/api/activity/topics/:id/scans",
		params: idParam,
		query: tableQuery,
		response: activityScansPage,
	},
	"activityClient.fetchTopicInviteBadges": {
		method: "GET",
		path: "/api/invites/topics/pending",
		query: topicInviteBadgesQuery,
		response: topicInviteBadgesResponse,
	},
	"activityClient.sendAcceptInvite": {
		method: "POST",
		path: "/api/invites/:id/accept",
		params: idParam,
		response: inviteAcceptResponse,
	},
	"activityClient.sendDeclineInvite": {
		method: "POST",
		path: "/api/invites/:id/decline",
		params: idParam,
		response: okResponse,
	},
	"activityClient.sendDeleteTopicInvite": {
		method: "DELETE",
		path: "/api/topics/:id/invite",
		params: idParam,
		body: { json: inviteDeletePayload },
		response: okResponse,
	},

	// the app sign-up gate
	"authClient.fetchAppSignupChallenge": {
		method: "POST",
		path: "/api/signup-gate/app-challenge",
		response: appSignupChallengeResponse,
	},
	"authClient.passAppSignupGate": {
		method: "POST",
		path: "/api/signup-gate/app",
		body: { json: appSignupProofPayload },
		response: okResponse,
	},

	// billing
	"billingClient.fetchInspectionConnection": {
		method: "GET",
		path: "/api/inspection-provider",
		response: inspectionConnectionState,
	},
	"billingClient.saveInspectionConnection": {
		method: "POST",
		path: "/api/inspection-provider",
		body: { json: inspectionConnectionChange },
		response: z.object({ saved: z.boolean() }),
	},
	"billingClient.fetchRepositoryChoices": {
		method: "GET",
		path: "/api/billing/repositories",
		response: inspectionRepositoryChoices,
	},
	"billingClient.saveRepositoryPriorities": {
		method: "PUT",
		path: "/api/billing/repositories",
		body: { json: repositoryPriorities },
		response: z.object({ saved: z.boolean() }),
	},
	"billingClient.fetchBillingState": {
		method: "GET",
		path: "/api/billing/state",
		query: userIdQuery,
		response: billingWireState,
	},
	"billingClient.sendStoreCheckoutStarted": {
		method: "POST",
		path: "/api/billing/store/checkout",
		body: { json: storeCheckoutPayload },
		response: okResponse,
	},
	"billingClient.sendStoreSubscriptionSync": {
		method: "POST",
		path: "/api/billing/store/sync",
		body: { json: storeSubscriptionSyncPayload },
		response: billingWireState,
	},
	// an admin's search for users
	"adminClient.fetchUserSearchPage": {
		method: "GET",
		path: "/api/admin/console/accounts",
		query: userSearchQuery,
		response: userSearchPage,
	},

	// profiles and the account
	"profileClient.sendProfileOrderBatch": {
		method: "PATCH",
		path: "/api/profile-order",
		body: { json: featuredOrderBatch },
		response: okResponse,
	},
	"profileClient.fetchProfileRankChoicesPage": {
		method: "GET",
		path: "/api/profile-order",
		query: profileRankChoicesQuery,
		response: profileRankChoicesPage,
	},
	"profileClient.fetchProfile": {
		method: "GET",
		path: "/api/profiles/:userId",
		params: userIdParam,
		query: profileWithTeamsQuery,
		response: profileResponse,
	},
	"profileClient.fetchProfileTopicPostsPage": {
		method: "GET",
		path: "/api/profiles/:userId/topic-posts",
		params: userIdParam,
		query: profilePageQuery,
		response: topicPostCardsPage,
	},
	"profileClient.fetchProfileTopicCardsPage": {
		method: "GET",
		path: "/api/profiles/:userId/topic-cards",
		params: userIdParam,
		query: profileTopicCardsQuery,
		response: profileTopicCardsPage,
	},
	"profileClient.fetchProfileTopicsPage": {
		method: "GET",
		path: "/api/profiles/:userId/topics",
		params: userIdParam,
		query: profilePageQuery,
		response: profileTopicsPage,
	},
	"profileClient.fetchProfileTeamsPage": {
		method: "GET",
		path: "/api/profiles/:userId/teams",
		params: userIdParam,
		query: profileTeamsQuery,
		response: teamSummariesPage,
	},
	"profileClient.fetchProfileTeamStatuses": {
		method: "GET",
		path: "/api/profiles/:userId/team-statuses",
		params: userIdParam,
		query: profileTeamStatusesQuery,
		response: profileTeamStatusesResponse,
	},
	"profileClient.sendAvatarSource": {
		method: "POST",
		path: "/api/avatars",
		body: { multipart: z.object({ avatarSource: z.enum(["generated", "oauth"]) }) },
		response: okResponse,
	},
	"profileClient.sendDeleteAccount": { method: "DELETE", path: "/api/users/me", response: okResponse },
	"profileClient.sendInviteAccess": {
		method: "POST",
		path: "/api/users/me/invite-access",
		body: { json: inviteAccessPayload },
		response: okResponse,
	},
	"profileClient.sendNotificationsEmailPreference": {
		method: "POST",
		path: "/api/users/me/notifications-email",
		body: { json: notificationsEmailPayload },
		response: okResponse,
	},
	"profileClient.sendUsername": {
		method: "POST",
		path: "/api/usernames",
		body: { json: usernamePayload },
		response: okResponse,
	},
	"profileClient.uploadAvatarBody": {
		method: "POST",
		path: "/api/avatars",
		body: { multipart: multipartFile("avatar") },
		response: okResponse,
	},

	// push
	"pushClient.sendDeletePushDevice": {
		method: "DELETE",
		path: "/api/push-devices",
		body: { json: pushDeviceDeletePayload },
		response: okResponse,
	},
	"pushClient.sendPushDevice": {
		method: "POST",
		path: "/api/push-devices",
		body: { json: pushDevicePayload },
		response: okResponse,
	},
	"pushClient.sendPushPreference": {
		method: "POST",
		path: "/api/users/me/push-preferences",
		body: { json: pushPreferencePayload },
		response: okResponse,
	},

	// the Terms
	"termsClient.sendTermsAcceptance": {
		method: "POST",
		path: "/api/users/me/terms-acceptance",
		response: termsAcceptanceResponse,
	},
}
