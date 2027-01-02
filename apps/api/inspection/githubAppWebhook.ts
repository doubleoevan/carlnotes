import { db } from "@carlnotes/db"
import { queueRevokedRepositories } from "@carlnotes/db/inspectionMetadata"
import {
	githubAppDeliveries,
	githubRepositoryGrants as grants,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"

import { trackBotEvent } from "@carlnotes/server/analytics"
import { isGitHubAppDelivery } from "@carlnotes/server/githubApp"
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { AppContext } from "../currentUser"
import { clearHomeCaches } from "../topic/homeOrder"

const identity = z.object({ id: z.number().int().positive() })
const githubAppEventSchema = z.object({
	action: z.string().optional(),
	installation: identity.extend({ suspended_at: z.string().nullish() }),
	repository: identity.extend({ default_branch: z.string().optional() }).optional(),
	repositories_removed: z.array(identity).max(50000).optional(),
	ref: z.string().optional(),
	deleted: z.boolean().optional(),
})
type GitHubAppDelivery = z.infer<typeof githubAppEventSchema>

function toRepositoryAccessChange(
	githubEventName: string,
	action?: string,
): "private" | "deleted" | "checking" | "checkingArchive" {
	if (githubEventName === "repository") {
		if (action === "privatized") {
			return "private"
		}
		if (action === "deleted") {
			return "deleted"
		}
		// Verify that an archive remains public before retaining the report.
		if (action === "archived") {
			return "checkingArchive"
		}
	}
	return "checking"
}

// Ignore suspensions from before reconnect. GitHub reports time in whole seconds.
function toGrantSuspensionFilter(
	githubEventName: string,
	webhookDelivery: GitHubAppDelivery,
): ReturnType<typeof sql> | undefined {
	const suspendedAt = webhookDelivery.installation.suspended_at
	if (githubEventName !== "installation" || webhookDelivery.action !== "suspend" || !suspendedAt) {
		return undefined
	}
	// Treat an invalid timestamp as an undated loss.
	const suspendedAtMs = Date.parse(suspendedAt)
	return Number.isFinite(suspendedAtMs)
		? sql`${grants.updatedAt} < ${new Date(suspendedAtMs + 1000).toISOString()}::timestamptz`
		: undefined
}

// Installation availability is restored only by an authenticated reconnect.
function toRemovedRepositoryIds(githubEventName: string, webhookDelivery: GitHubAppDelivery): number[] | null {
	if (
		githubEventName === "installation" &&
		(webhookDelivery.action === "suspend" || webhookDelivery.action === "deleted")
	) {
		return null
	}

	// select repositories removed from the installation
	if (githubEventName === "installation_repositories" && webhookDelivery.action === "removed") {
		return [...new Set((webhookDelivery.repositories_removed ?? []).map((repository) => repository.id))]
	}

	// handle loss of repository access
	if (
		githubEventName === "repository" &&
		webhookDelivery.repository &&
		["archived", "deleted", "privatized", "transferred"].includes(webhookDelivery.action ?? "")
	) {
		return [webhookDelivery.repository.id]
	}

	// ignore events that leave repository access intact
	return []
}

/** Verifies the signature and disables affected grants before clearing cached lists. */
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
	const deliveryParseResult = githubAppEventSchema.safeParse(
		await new Response(webhookBodyBytes).json().catch(() => null),
	)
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
	const removedRepositoryIds = toRemovedRepositoryIds(githubEventName, webhookDelivery)
	if (removedRepositoryIds?.length === 0) {
		return webhookContext.json({ ok: true })
	}

	// claim revocations and schedule cleanup in one transaction
	const accessChange = toRepositoryAccessChange(githubEventName, webhookDelivery.action)
	const isPrivacyLossConfirmed = accessChange === "private" || accessChange === "deleted"
	const isDeliveryClaimed = await db.transaction(async (transaction) => {
		const [claimedDelivery] = await transaction
			.insert(githubAppDeliveries)
			.values({ id: deliveryId })
			.onConflictDoNothing()
			.returning()
		// skip a delivery another transaction has already claimed
		if (!claimedDelivery) {
			return
		}

		// Disable access through the installation before queuing cleanup.
		const revokedGrants = await transaction
			.update(grants)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(grants.installationId, webhookDelivery.installation.id),
					toGrantSuspensionFilter(githubEventName, webhookDelivery),
					removedRepositoryIds ? inArray(grants.githubRepositoryId, removedRepositoryIds) : undefined,
					isPrivacyLossConfirmed ? undefined : isNull(grants.revokedAt),
				),
			)
			.returning({ id: grants.id })
		await queueRevokedRepositories(
			transaction,
			revokedGrants.map((revokedGrant) => revokedGrant.id),
			deliveryId,
			accessChange,
		)
		return true
	})

	// Invalidate visitor lists before acknowledging a signed privacy change.
	if (isPrivacyLossConfirmed) {
		await clearHomeCaches()
	}

	// count only newly claimed deliveries after the transaction commits
	if (isDeliveryClaimed) {
		trackBotEvent("github_app_webhook_processed", "webhook", { entryPoint: "webhook", kind: "installation" })
	}
	return webhookContext.json({ ok: true })
}

async function queuePush(deliveryId: string, webhookDelivery: GitHubAppDelivery): Promise<boolean> {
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
