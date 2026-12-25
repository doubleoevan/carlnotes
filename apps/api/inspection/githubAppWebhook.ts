import { db } from "@carlnotes/db"
import { queueRevokedRepositories } from "@carlnotes/db/inspectionMetadata"
import {
	githubAppDeliveries,
	githubRepositoryGrants as grants,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"

import { trackBotEvent } from "@carlnotes/server/analytics"
import { isGitHubAppDelivery } from "@carlnotes/server/githubApp"
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { AppContext } from "../currentUser"

const identity = z.object({ id: z.number().int().positive() })
const eventData = z.object({
	action: z.string().optional(),
	installation: identity,
	repository: identity.extend({ default_branch: z.string().optional() }).optional(),
	repositories_removed: z.array(identity).optional(),
	ref: z.string().optional(),
	deleted: z.boolean().optional(),
})
type Delivery = z.infer<typeof eventData>

// Installation availability is restored only by an authenticated reconnect.
function removedIds(event: string, data: Delivery): number[] | null {
	if (event === "installation" && (data.action === "suspend" || data.action === "deleted")) {
		return null
	}

	// select repositories removed from the installation
	if (event === "installation_repositories" && data.action === "removed") {
		return (data.repositories_removed ?? []).map((repository) => repository.id)
	}

	// handle loss of repository access
	if (
		event === "repository" &&
		data.repository &&
		["archived", "deleted", "privatized", "transferred"].includes(data.action ?? "")
	) {
		return [data.repository.id]
	}

	// ignore events that leave repository access intact
	return []
}

/** Verify raw bytes, fence the installations, then run idempotent cache cleanup before acknowledging. */
export async function githubAppWebhook(webhookContext: AppContext): Promise<Response> {
	const webhookBodyBytes = new Uint8Array(await webhookContext.req.arrayBuffer())
	if (!isGitHubAppDelivery(webhookBodyBytes, webhookContext.req.header("x-hub-signature-256") ?? "")) {
		return webhookContext.json({ error: "Invalid signature" }, 401)
	}

	// validate the delivery identity before claiming it
	const deliveryId = webhookContext.req.header("x-github-delivery")
	const githubEventName = webhookContext.req.header("x-github-event") ?? ""
	if (!deliveryId || deliveryId.length > 100) {
		return webhookContext.json({ error: "Missing delivery" }, 400)
	}
	if (githubEventName === "ping") {
		return webhookContext.json({ ok: true })
	}

	// validate the signed payload before touching grants
	const deliveryParseResult = eventData.safeParse(await new Response(webhookBodyBytes).json().catch(() => null))
	if (!deliveryParseResult.success) {
		return webhookContext.json({ error: "Invalid event" }, 400)
	}

	// count a push only after its claim commits
	const webhookDelivery = deliveryParseResult.data
	if (githubEventName === "push") {
		if (await queuePush(deliveryId, webhookDelivery)) {
			trackBotEvent("github_app_webhook_processed", "webhook", { entryPoint: "webhook", kind: "push" })
		}
		return webhookContext.json({ ok: true })
	}

	// skip events that leave repository access unchanged
	const removedRepositoryIds = removedIds(githubEventName, webhookDelivery)
	if (removedRepositoryIds?.length === 0) {
		return webhookContext.json({ ok: true })
	}

	// claim revocations and schedule cleanup in one transaction
	const isDeliveryProcessed = await db.transaction(async (transaction) => {
		const [claimedDelivery] = await transaction
			.insert(githubAppDeliveries)
			.values({ id: deliveryId })
			.onConflictDoNothing()
			.returning()
		// skip a delivery another transaction has already claimed
		if (!claimedDelivery) {
			return
		}

		// restrict revocation to the affected grants
		const revokedGrants = await transaction
			.update(grants)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(grants.installationId, webhookDelivery.installation.id),
					removedRepositoryIds ? inArray(grants.githubRepositoryId, removedRepositoryIds) : undefined,
					isNull(grants.revokedAt),
				),
			)
			.returning({ id: grants.id })
		await queueRevokedRepositories(
			transaction,
			revokedGrants.map((revokedGrant) => revokedGrant.id),
			deliveryId,
		)
		return true
	})

	// count only newly claimed deliveries after the transaction commits
	if (isDeliveryProcessed) {
		trackBotEvent("github_app_webhook_processed", "webhook", { entryPoint: "webhook", kind: "installation" })
	}
	return webhookContext.json({ ok: true })
}

async function queuePush(deliveryId: string, webhookDelivery: Delivery): Promise<boolean> {
	// ignore deletions and pushes outside the default branch
	const repository = webhookDelivery.repository
	if (
		!repository?.default_branch ||
		webhookDelivery.deleted ||
		webhookDelivery.ref !== `refs/heads/${repository.default_branch}`
	) {
		return false
	}
	// leave commit selection to the worker
	return db.transaction(async (transaction) => {
		const [claimedDelivery] = await transaction
			.insert(githubAppDeliveries)
			.values({ id: deliveryId })
			.onConflictDoNothing()
			.returning({ id: githubAppDeliveries.id })

		// skip repeated delivery IDs
		if (!claimedDelivery) {
			return false
		}

		// match only active grants for the pushed repository
		const activeGrantIdsQuery = transaction
			.select({ id: grants.id })
			.from(grants)
			.where(
				and(
					eq(grants.installationId, webhookDelivery.installation.id),
					eq(grants.githubRepositoryId, repository.id),
					isNull(grants.revokedAt),
				),
			)

		// leave out the Topics whose schedule is paused
		const pausedTopicIdsQuery = transaction
			.select({ id: topics.id })
			.from(topics)
			.where(isNotNull(topics.schedulePausedAt))
		await transaction
			.update(inspectionRepositories)
			.set({
				firstPushAt: sql`coalesce(${inspectionRepositories.firstPushAt},now())`,
				// Settlement compares JS timestamps. Even same-millisecond deliveries need distinct values.
				latestPushAt: sql`greatest(date_trunc('milliseconds', clock_timestamp()), ${inspectionRepositories.latestPushAt} + interval '1 millisecond')`,
				nextInspectionCheckAt: new Date(),
			})
			.where(
				and(
					eq(inspectionRepositories.githubRepositoryId, repository.id),
					inArray(inspectionRepositories.githubGrantId, activeGrantIdsQuery),
					isNull(inspectionRepositories.pausedAt),
					notInArray(inspectionRepositories.topicId, pausedTopicIdsQuery),
				),
			)
		return true
	})
}
