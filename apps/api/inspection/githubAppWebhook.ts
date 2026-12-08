import { db } from "@carlnotes/db"
import { queueRevokedRepositories } from "@carlnotes/db/inspectionMetadata"
import {
	githubAppDeliveries,
	githubRepositoryGrants as grants,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspections"

import { isGitHubAppDelivery } from "@carlnotes/server/githubApp"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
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
	if (event === "installation_repositories" && data.action === "removed") {
		return (data.repositories_removed ?? []).map((repository) => repository.id)
	}
	if (
		event === "repository" &&
		data.repository &&
		["archived", "deleted", "privatized", "transferred"].includes(data.action ?? "")
	) {
		return [data.repository.id]
	}
	return []
}

/** Verify raw bytes, fence the installations, then run idempotent cache cleanup before acknowledging. */
export async function githubAppWebhook(c: AppContext): Promise<Response> {
	const bytes = new Uint8Array(await c.req.arrayBuffer())
	if (!isGitHubAppDelivery(bytes, c.req.header("x-hub-signature-256") ?? "")) {
		return c.json({ error: "Invalid signature" }, 401)
	}
	const id = c.req.header("x-github-delivery")
	const event = c.req.header("x-github-event") ?? ""
	if (!id || id.length > 100) {
		return c.json({ error: "Missing delivery" }, 400)
	}
	if (event === "ping") {
		return c.json({ ok: true })
	}
	const parsed = eventData.safeParse(await new Response(bytes).json().catch(() => null))
	if (!parsed.success) {
		return c.json({ error: "Invalid event" }, 400)
	}

	// Mark access unavailable first. A failed cleanup can be retried without resending a pause notification.
	const data = parsed.data
	if (event === "push") {
		await queuePush(id, data)
		return c.json({ ok: true })
	}
	const ids = removedIds(event, data)
	if (ids?.length === 0) {
		return c.json({ ok: true })
	}
	await db.transaction(async (tx) => {
		const [delivery] = await tx.insert(githubAppDeliveries).values({ id }).onConflictDoNothing().returning()
		if (!delivery) {
			return
		}
		const revoked = await tx
			.update(grants)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(grants.installationId, data.installation.id),
					ids ? inArray(grants.githubRepositoryId, ids) : undefined,
					isNull(grants.revokedAt),
				),
			)
			.returning({ id: grants.id })
		await queueRevokedRepositories(
			tx,
			revoked.map((row) => row.id),
			id,
		)
	})
	return c.json({ ok: true })
}

async function queuePush(id: string, data: Delivery): Promise<void> {
	const repository = data.repository
	if (!repository?.default_branch || data.deleted || data.ref !== `refs/heads/${repository.default_branch}`) {
		return
	}
	// Resolve the live SHA when the worker takes the pending change. No pushed filenames or SHAs are trusted.
	await db.transaction(async (tx) => {
		const [claimed] = await tx
			.insert(githubAppDeliveries)
			.values({ id })
			.onConflictDoNothing()
			.returning({ id: githubAppDeliveries.id })
		if (!claimed) {
			return
		}
		const active = tx
			.select({ id: grants.id })
			.from(grants)
			.where(
				and(
					eq(grants.installationId, data.installation.id),
					eq(grants.githubRepositoryId, repository.id),
					isNull(grants.revokedAt),
				),
			)
		await tx
			.update(inspectionRepositories)
			.set({
				firstPushAt: sql`coalesce(${inspectionRepositories.firstPushAt},now())`,
				// Settlement compares JS timestamps. Even same-millisecond deliveries need distinct values.
				latestPushAt: sql`greatest(date_trunc('milliseconds', clock_timestamp()), ${inspectionRepositories.latestPushAt} + interval '1 millisecond')`,
			})
			.where(
				and(
					eq(inspectionRepositories.githubRepositoryId, repository.id),
					inArray(inspectionRepositories.githubGrantId, active),
					isNull(inspectionRepositories.pausedAt),
				),
			)
	})
}
