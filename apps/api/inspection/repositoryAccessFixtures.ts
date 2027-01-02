import { expect, mock, spyOn } from "bun:test"
import { createHmac } from "node:crypto"
import { db } from "@carlnotes/db"
import { protectedRepository, replaceGitHubRepositoryGrants } from "@carlnotes/db/inspectionMetadata"
import {
	githubAppDeliveries,
	githubRepositoryGrants,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as store from "@carlnotes/db/store"
import * as email from "@carlnotes/emails/inspectionNoticeEmail"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { SHOP_REPOSITORY } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import { finishRepositoryRevocations } from "@carlnotes/pipeline/inspections/revokedRepositories"
import * as indexing from "@carlnotes/pipeline/topicIndexing"
import { eq, inArray } from "drizzle-orm"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toAcceptedTermsFields } from "../testSession"
import * as homeOrder from "../topic/homeOrder"
import { githubAppWebhook } from "./githubAppWebhook"

const githubWebhook = new Hono<AppEnv>().post("/", githubAppWebhook)
const sweepSignal = new AbortController().signal
const deliveryIds: string[] = []
const ownerIds: string[] = []
const previousSettings = new Map<string, string | undefined>()

export async function cleanUpRepositoryAccess(): Promise<void> {
	// Restore the caller's settings even on assertion failure.
	mock.restore()
	for (const [settingName, previousValue] of previousSettings) {
		if (previousValue === undefined) {
			delete Bun.env[settingName]
		} else {
			Bun.env[settingName] = previousValue
		}
	}
	// Delete only the users and deliveries made by this fixture.
	previousSettings.clear()
	if (isIsolatedInspectionDatabase && ownerIds.length) {
		await db.delete(githubAppDeliveries).where(inArray(githubAppDeliveries.id, deliveryIds.splice(0)))
		await db.delete(users).where(inArray(users.id, ownerIds.splice(0)))
	}
}

// Sign each event locally and deliver the same bytes on retries.
export async function deliverGitHubEvent(
	githubEventName: string,
	action: string,
	deliveryId = crypto.randomUUID(),
	installationId = 11,
	suspendedAt?: string,
): Promise<void> {
	const repository = { id: 42, default_branch: "main" }
	const webhookBody = JSON.stringify({
		installation: { id: installationId, suspended_at: suspendedAt },
		action,
		repository,
		repositories_removed: [repository],
		ref: "refs/heads/main",
	})
	const webhookSignature = createHmac("sha256", Bun.env.GITHUB_APP_WEBHOOK_SECRET ?? "")
		.update(webhookBody)
		.digest("hex")
	deliveryIds.push(deliveryId)
	const webhookResponse = await githubWebhook.request("/", {
		method: "POST",
		body: webhookBody,
		headers: {
			"x-github-event": githubEventName,
			"x-github-delivery": deliveryId,
			"x-hub-signature-256": `sha256=${webhookSignature}`,
		},
	})
	expect(webhookResponse.status).toBe(200)
}

export function reconnectRepository(
	ownerId: string,
	installationId = 22,
	fullName = "new/shop",
	isPrivate = false,
): ReturnType<typeof replaceGitHubRepositoryGrants> {
	return replaceGitHubRepositoryGrants(
		ownerId,
		installationId,
		[{ id: 42, full_name: fullName, private: isPrivate }],
		321,
	)
}

// biome-ignore lint/nursery/useExplicitReturnType: preserve the inferred mock and database row types.
export async function createRepositoryAccessFixture(isPrivate = false, isSecurityInspection = false) {
	// Use generated credentials that cannot reach any installation.
	for (const [settingName, fixtureValue] of Object.entries({
		GITHUB_APP_ID: "1",
		GITHUB_APP_SLUG: "fixture",
		GITHUB_APP_CLIENT_ID: "fixture",
		GITHUB_APP_CLIENT_SECRET: crypto.randomUUID(),
		GITHUB_APP_PRIVATE_KEY: "fixture",
		GITHUB_APP_WEBHOOK_SECRET: crypto.randomUUID(),
	})) {
		previousSettings.set(settingName, Bun.env[settingName])
		Bun.env[settingName] = fixtureValue
	}

	// Stub every external effect, including public reads, email and object deletion.
	spyOn(homeOrder, "clearHomeCaches").mockResolvedValue(undefined)
	const sendNotice = spyOn(email, "sendInspectionNoticeEmail").mockResolvedValue({ outcome: "accepted" })
	const listSnapshotKeys = spyOn(store, "listStoredObjectKeys").mockResolvedValue([])
	spyOn(store, "recordPendingObjectDeletions").mockResolvedValue(undefined)
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	spyOn(indexing, "refreshChangedTopic").mockResolvedValue(undefined)
	// Give each test its own user and Topic.
	const ownerId = crypto.randomUUID()
	const topicId = crypto.randomUUID()
	ownerIds.push(ownerId)

	// Attach the old installation by repository id.
	await db.insert(users).values({
		id: ownerId,
		name: ownerId,
		username: ownerId,
		usernameNormalized: ownerId,
		email: `${ownerId}@example.test`,
		plan: "enterpriseScale",
		...toAcceptedTermsFields(),
	})
	await reconnectRepository(ownerId, 11, "old/shop", isPrivate)
	const [repositoryGrant] = await db
		.select()
		.from(githubRepositoryGrants)
		.where(eq(githubRepositoryGrants.ownerId, ownerId))
	// Keep Security Topics private even when the repository is public.
	const inspectionKind = isSecurityInspection ? "security" : "performance"
	const repositoryVisibility = isPrivate ? "private" : "public"
	await db.insert(topics).values({
		id: topicId,
		name: "My Inspection",
		prompt: "secret-branch",
		ownerId,
		topicKind: "inspection",
		inspectionKind,
		visibility: isPrivate || isSecurityInspection ? "private" : "public",
	})

	// Keep recognizable private fields so a page or list leak fails the test.
	await db.insert(inspectionRepositories).values({
		topicId,
		ownerId,
		inspectionKind,
		githubRepositoryId: 42,
		githubGrantId: repositoryGrant?.id,
		inspectableBytes: 400,
		repositoryVisibility,
		scheduledFrequency: "push",
		...protectedRepository(
			{ githubOwner: "old", githubName: "shop", defaultBranch: "secret-branch" },
			repositoryVisibility,
		),
	})
	const githubRepository = {
		...SHOP_REPOSITORY,
		githubRepositoryId: 42,
		githubOwner: "old",
		githubName: "shop",
		defaultBranch: "main",
	}
	const readRepositoryById = mock(async (_githubRepositoryId: number) => githubRepository)
	const runAccessSweep = (): Promise<void> => finishRepositoryRevocations(sweepSignal, { readRepositoryById })

	// Read the stored state after every transition.
	const readStoredRepository = async (): Promise<typeof inspectionRepositories.$inferSelect> => {
		const [storedRepository] = await db
			.select()
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
		// Fail the test if a cleanup removed the repository itself.
		if (!storedRepository) {
			throw new Error("Missing fixture")
		}
		return storedRepository
	}
	// Read the Topic independently of its repository.
	const readTopic = async (): Promise<typeof topics.$inferSelect | undefined> =>
		(await db.select().from(topics).where(eq(topics.id, topicId)))[0]
	return {
		ownerId,
		topicId,
		sendNotice,
		listSnapshotKeys,
		githubRepository,
		readRepositoryById,
		runAccessSweep,
		readStoredRepository,
		readTopic,
	}
}
