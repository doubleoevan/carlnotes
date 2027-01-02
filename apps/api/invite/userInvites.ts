// the invites that name a person, by email or by @username

import type { Invite } from "@carlnotes/contracts/invites"
import type { UserInvitePayload } from "@carlnotes/contracts/payloads"
import { userInvitePayload } from "@carlnotes/contracts/payloads"
import { toNormalizedUsername } from "@carlnotes/contracts/usernames"
import { type DbHandle, db } from "@carlnotes/db"
import { canCreateInvitesToday } from "@carlnotes/db/inviteLimits"
import { assertPersonalSourcesConverted, lockTopicWithSameOwner } from "@carlnotes/db/personalSourcesLocks"
import { invites } from "@carlnotes/db/schema/invites"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { zValidator } from "@hono/zod-validator"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { isAllowed } from "../authorization"
import { isConnected, loadConnectedUserIds } from "../connections"
import { type AppEnv, currentUser } from "../currentUser"
import { toTeamRole } from "../team/members"
import { hasUserBlock, loadBlockerUserIds } from "../userBlocks"
import { startUserInviteEmail } from "./emails"
import { toInvite } from "./invites"

// the target an invite opens and the ways a user-invite creation is rejected
export type InviteTarget = { topicId: string } | { teamId: string }
export type UserInviteRejection = "forbidden" | "unknown-username" | "not-accepting" | "limited"

// the resolved recipient of a user invite: the account and its invite-access setting
type InviteRecipient = { id: string; email: string; inviteAccess: (typeof users.$inferSelect)["inviteAccess"] }

/**
 * Create an invite that names a person, by username or by email, for a topic or a team.
 * Resolution, the recipient's invite-access setting, and the computed limit are all checked before anything is written.
 */
export async function createUserInvite(
	senderUserId: string,
	inviteTarget: InviteTarget,
	address: UserInvitePayload,
): Promise<Invite | UserInviteRejection> {
	// check that the sender may invite, and keep the Topic that the check read
	const invitableTopic = await loadInvitableTopic(senderUserId, inviteTarget)
	if (invitableTopic === "forbidden") {
		return "forbidden"
	}

	// the invite recipient: required for a username, optional for an address nobody holds yet
	const inviteRecipient = await resolveInviteRecipient(address)
	if (address.username !== undefined && !inviteRecipient) {
		return "unknown-username"
	}

	// the recipient's invite-access setting and the sender's connection to them, read once and used twice
	const isConnectedRecipient = inviteRecipient ? await isConnected(senderUserId, inviteRecipient.id) : false
	if (
		inviteRecipient &&
		(isInviteRejected(inviteRecipient.inviteAccess, isConnectedRecipient) ||
			(await hasUserBlock(inviteRecipient.id, senderUserId)))
	) {
		return "not-accepting"
	}

	// only an email invite draws from the daily limit
	if (address.email && !(await canCreateInvitesToday(senderUserId, 1, isConnectedRecipient))) {
		return "limited"
	}

	// save the invite: a pending invite is a no-op, a declined one reopens, a new one inserts
	const inviteRecipientEmail = address.email ?? null
	const inviteStatus = await db.transaction(async (transaction) => {
		// lock the topic against a confirmation of Personal sources, and stop if a takeover changed the owner
		if (invitableTopic) {
			await lockTopicWithSameOwner(transaction, invitableTopic)
			await assertPersonalSourcesConverted(transaction, invitableTopic.id)
		}
		return await upsertUserInvite(transaction, inviteTarget, senderUserId, {
			recipientUserId: inviteRecipient?.id ?? null,
			email: inviteRecipientEmail,
			matchEmail: inviteRecipientEmail ?? inviteRecipient?.email ?? null,
		})
	})
	if (inviteStatus === "forbidden") {
		return "forbidden"
	}

	// only the email path sends mail, and only when the save created or reopened an invite row
	if (inviteRecipientEmail && inviteStatus.isCreated) {
		startUserInviteEmail(inviteTarget, senderUserId, inviteRecipientEmail, inviteStatus.invite.token)
	}
	return inviteStatus.invite
}

// the recipients whose invite-access setting, or whose block of the sender, rejects the invite. a block rejects in the
// same words as the setting. the sender never learns of the user block
async function loadRejectingUserIds(inviteRecipients: InviteRecipient[], senderUserId: string): Promise<Set<string>> {
	if (inviteRecipients.length === 0) {
		return new Set()
	}

	// the sender's connections and blocks among the recipients, each in one query
	const recipientUserIds = inviteRecipients.map((inviteRecipient) => inviteRecipient.id)
	const [connectedUserIds, blockerUserIds] = await Promise.all([
		loadConnectedUserIds(senderUserId, recipientUserIds),
		loadBlockerUserIds(recipientUserIds, senderUserId),
	])
	return new Set(
		inviteRecipients
			.filter(
				({ id, inviteAccess }) => isInviteRejected(inviteAccess, connectedUserIds.has(id)) || blockerUserIds.has(id),
			)
			.map((inviteRecipient) => inviteRecipient.id),
	)
}

// write the user's invite row: an existing pending invite is a no-op
async function upsertUserInvite(
	transaction: DbHandle,
	target: InviteTarget,
	senderUserId: string,
	recipientIdentity: { recipientUserId: string | null; email: string | null; matchEmail: string | null },
): Promise<{ invite: Invite; isCreated: boolean } | "forbidden"> {
	// check for the person's pending invite to this target by email or user id
	const pendingInvite = await findUserInvite(
		transaction,
		target,
		recipientIdentity.recipientUserId,
		recipientIdentity.matchEmail,
	)
	if (pendingInvite && !pendingInvite.declinedAt) {
		return { invite: toInvite(pendingInvite), isCreated: false }
	}
	if (pendingInvite) {
		const reopened = await reopenInvite(transaction, pendingInvite.id, senderUserId)
		return reopened === "forbidden" ? "forbidden" : { invite: reopened, isCreated: true }
	}

	// the invite row, one use, storing the email address if any, and the resolved user id if any
	const [invite] = await transaction
		.insert(invites)
		.values({
			...target,
			email: recipientIdentity.email,
			invitedUserId: recipientIdentity.recipientUserId,
			invitedByUserId: senderUserId,
		})
		.onConflictDoNothing()
		.returning()
	if (invite) {
		return { invite: toInvite(invite), isCreated: true }
	}

	// the race condition backstop: a concurrent creation already wrote this person's row, which is the same no-op
	const existingInvite = await findUserInvite(
		transaction,
		target,
		recipientIdentity.recipientUserId,
		recipientIdentity.matchEmail,
	)
	return existingInvite ? { invite: toInvite(existingInvite), isCreated: false } : "forbidden"
}

// the Topic that the sender may invite to, null for a Team that the sender is in, or "forbidden"
async function loadInvitableTopic(
	senderUserId: string,
	inviteTarget: InviteTarget,
): Promise<typeof topics.$inferSelect | null | "forbidden"> {
	if ("teamId" in inviteTarget) {
		return (await toTeamRole(senderUserId, inviteTarget.teamId)) === null ? "forbidden" : null
	}

	// the topic path mirrors the link-invite authority
	const [topic] = await db.select().from(topics).where(eq(topics.id, inviteTarget.topicId))
	const canInviteToTopic =
		topic &&
		(await isAllowed(senderUserId, "topic:edit", topic)) &&
		(await isAllowed(senderUserId, "topic:invite", topic))
	return canInviteToTopic ? topic : "forbidden"
}

// the account an email address names, or null if nobody has it yet
async function resolveInviteRecipient(address: UserInvitePayload): Promise<InviteRecipient | null> {
	if (address.email !== undefined) {
		const [byEmail] = await db
			.select({ id: users.id, email: users.email, inviteAccess: users.inviteAccess })
			.from(users)
			.where(eq(users.email, address.email))
		return byEmail ?? null
	}

	// the username's normalized form finds the user, no matter how the sender spelled it
	const [byUsername] = await db
		.select({ id: users.id, email: users.email, inviteAccess: users.inviteAccess })
		.from(users)
		.where(eq(users.usernameNormalized, toNormalizedUsername(address.username ?? "")))
	return byUsername ?? null
}

// whether the recipient's invite-access setting rejects this sender: nobody rejects everyone, connected access rejects strangers
export function isInviteRejected(inviteAccess: InviteRecipient["inviteAccess"], isConnectedSender: boolean): boolean {
	if (inviteAccess === "nobody") {
		return true
	}
	return inviteAccess === "connected" && !isConnectedSender
}

// the target's existing row for this user, matched by user id or by address so modes share one slot
async function findUserInvite(
	transaction: DbHandle,
	target: InviteTarget,
	recipientUserId: string | null,
	email: string | null,
): Promise<typeof invites.$inferSelect | undefined> {
	// with nobody to match there is nothing to find
	if (!recipientUserId && !email) {
		return undefined
	}
	const targetFilter = "topicId" in target ? eq(invites.topicId, target.topicId) : eq(invites.teamId, target.teamId)
	// either email or username reaches the row, so a resolved email invite and a username invite share one slot
	const [existingInvite] = await transaction
		.select()
		.from(invites)
		.where(
			// an absent identifier matches nothing instead of everything
			and(
				targetFilter,
				or(
					recipientUserId ? eq(invites.invitedUserId, recipientUserId) : sql`false`,
					email ? eq(invites.email, email) : sql`false`,
				),
			),
		)
		.limit(1)
	return existingInvite
}

// a declined invite row reopens on an explicit re-invite
async function reopenInvite(
	transaction: DbHandle,
	inviteId: string,
	senderUserId: string,
): Promise<Invite | "forbidden"> {
	const [reopenedInvite] = await transaction
		.update(invites)
		.set({ declinedAt: null, invitedAt: new Date(), invitedByUserId: senderUserId })
		.where(eq(invites.id, inviteId))
		.returning()
	return reopenedInvite ? toInvite(reopenedInvite) : "forbidden"
}

// what checking a topic save's invitee list found, before the save writes anything
export type InviteeCheck =
	| { status: "ok"; invitedUserIdByEmail: Map<string, string | null>; newInvites: string[]; reinvitedEmails: string[] }
	| { status: "inviteeRejected"; email: string }
	| { status: "inviteLimit" }

/**
 * Checks a topic save's invitee list: each address against its account, each new recipient against their
 * invite-access setting, and the whole batch against the sender's computed limit.
 */
export async function checkTopicInvitees(
	senderUserId: string,
	topicId: string | null,
	inviteEmails: string[],
): Promise<InviteeCheck> {
	// the rows the topic already holds decide which invites are new and which re-invite a declined one
	const existingInviteRows = topicId
		? await db
				.select({ email: invites.email, declinedAt: invites.declinedAt })
				.from(invites)
				.where(and(eq(invites.topicId, topicId), inArray(invites.email, inviteEmails.length > 0 ? inviteEmails : [""])))
		: []
	// three buckets: pending, declined and re-invited, and new
	const pendingEmails = new Set(
		existingInviteRows.filter((inviteRow) => !inviteRow.declinedAt).map((inviteRow) => inviteRow.email),
	)
	const declinedEmails = new Set(
		existingInviteRows.filter((inviteRow) => inviteRow.declinedAt).map((inviteRow) => inviteRow.email),
	)
	const newInvites = inviteEmails.filter((email) => !pendingEmails.has(email) && !declinedEmails.has(email))
	const reinvitedEmails = inviteEmails.filter((email) => declinedEmails.has(email))

	// every address resolves to its account for the save
	const inviteRecipients: InviteRecipient[] = inviteEmails.length
		? await db
				.select({ id: users.id, email: users.email, inviteAccess: users.inviteAccess })
				.from(users)
				.where(inArray(users.email, inviteEmails))
		: []
	const inviteRecipientByEmail = new Map(
		inviteRecipients.map((inviteRecipient) => [inviteRecipient.email, inviteRecipient]),
	)
	const invitedUserIdByEmail = new Map(
		inviteEmails.map((email) => [email, inviteRecipientByEmail.get(email)?.id ?? null]),
	)

	// check only the newly invited and re-invited recipients. return the first rejected address in the list
	const rejectingUserIds = await loadRejectingUserIds(
		inviteRecipients.filter(({ email }) => !pendingEmails.has(email)),
		senderUserId,
	)
	const rejectedEmail = inviteEmails.find((email) => rejectingUserIds.has(inviteRecipientByEmail.get(email)?.id ?? ""))
	if (rejectedEmail) {
		return { status: "inviteeRejected", email: rejectedEmail }
	}

	// the whole batch of new and re-invited invitations draws from the computed limit at once
	const createInviteCount = newInvites.length + reinvitedEmails.length
	if (createInviteCount > 0 && !(await canCreateInvitesToday(senderUserId, createInviteCount))) {
		return { status: "inviteLimit" }
	}
	return { status: "ok", invitedUserIdByEmail, newInvites, reinvitedEmails }
}

// answer a user-invite creation: the invite, or its rejection on the status the target calls for
function respondUserInvite(
	context: Context<AppEnv>,
	inviteResult: Invite | UserInviteRejection,
	forbiddenStatus: 403 | 404,
): Response {
	// each rejection keeps its name, so the api client can tell an unknown username from a recipient who is not accepting
	if (inviteResult === "forbidden") {
		return context.json({ error: "forbidden" }, forbiddenStatus)
	}
	if (inviteResult === "unknown-username") {
		return context.json({ error: "unknown-username" }, 422)
	}
	// the recipient's setting and the sender's limit each answer with their own reason
	if (inviteResult === "not-accepting") {
		return context.json({ error: "not-accepting" }, 403)
	}
	if (inviteResult === "limited") {
		return context.json({ error: "daily invite limit reached" }, 429)
	}
	// past every rejection, the invite itself is the response
	return context.json({ invite: inviteResult })
}

// the user-invite routes: creating an invite for a topic or a team
export const userInvitesRoute = new Hono<AppEnv>()
	.post("/topics/:id/invites/user", zValidator("json", userInvitePayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// create the user invite, each rejection returning its own status
		const invite = await createUserInvite(userId, { topicId: context.req.param("id") }, context.req.valid("json"))
		return respondUserInvite(context, invite, 403)
	})
	.post("/teams/:id/invites/user", zValidator("json", userInvitePayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// create the user invite. a private team is not shown to non-members, so its forbidden status returns not found
		const invite = await createUserInvite(userId, { teamId: context.req.param("id") }, context.req.valid("json"))
		return respondUserInvite(context, invite, 404)
	})
