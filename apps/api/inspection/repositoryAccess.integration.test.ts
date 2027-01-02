import { afterEach, expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { isInspectionBlocked } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { checkInspectionRepositoryPause } from "@carlnotes/pipeline/inspections/checkInspectionRepositoryPause"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { isolatedDatabaseTest } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { pauseInspectionRepository } from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import * as stop from "@carlnotes/pipeline/inspections/stopInspection"
import * as githubApp from "@carlnotes/server/githubApp"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { eq } from "drizzle-orm"
import { homeRoute } from "../home/homeRoute"
import { loadHomeCards } from "../home/topicCards"
import { toSignedInApp } from "../testSession"
import { buildTopicFeeds, loadTopicSectionIds } from "../topic/feeds"
import { topicsRoute } from "../topic/topicsRoute"
import { readInspectionReadmeBadge } from "./inspectionReadmeBadge"
import {
	cleanUpRepositoryAccess,
	createRepositoryAccessFixture,
	deliverGitHubEvent,
	reconnectRepository,
} from "./repositoryAccessFixtures"

afterEach(cleanUpRepositoryAccess)

const accessLossEvents = [
	["installation", "deleted"],
	["installation", "suspend"],
	["installation_repositories", "removed"],
	["repository", "transferred"],
	["repository", "privatized"],
	["repository", "deleted"],
	["repository", "archived"],
] as const

for (const [githubEventName, githubAction] of accessLossEvents) {
	for (const isPrivate of [false, true]) {
		isolatedDatabaseTest(
			`${githubEventName}.${githubAction} on a ${isPrivate ? "private" : "public"} repository`,
			async () => {
				// Deliver twice and check the badge before the sweep can run.
				const fixture = await createRepositoryAccessFixture(isPrivate)
				const deliveryId = crypto.randomUUID()
				const shouldCloseAccess =
					isPrivate || (githubEventName === "repository" && ["privatized", "deleted"].includes(githubAction))
				await deliverGitHubEvent(githubEventName, githubAction, deliveryId)
				await deliverGitHubEvent(githubEventName, githubAction, deliveryId)
				expect(!!(await readInspectionReadmeBadge(fixture.topicId))).toBe(!shouldCloseAccess)

				// Let the owner returned by GitHub determine whether this is a move.
				if (githubAction === "transferred") {
					fixture.githubRepository.githubOwner = "new"
				}
				await fixture.runAccessSweep()
				await fixture.runAccessSweep()
				// Assert that retries have no side effects.
				const storedRepository = await fixture.readStoredRepository()
				expect(fixture.readRepositoryById).toHaveBeenCalledTimes(shouldCloseAccess ? 0 : 1)
				expect(fixture.listSnapshotKeys).toHaveBeenCalledTimes(shouldCloseAccess ? 1 : 0)
				expect(fixture.sendNotice).toHaveBeenCalledTimes(1)
				expect(!!(await readInspectionReadmeBadge(fixture.topicId))).toBe(!shouldCloseAccess)

				// Inspect the resulting reason and eligibility.
				expect((await fixture.readTopic())?.visibility).toBe(shouldCloseAccess ? "private" : "public")
				expect(storedRepository.pauseReason).toBe(
					shouldCloseAccess ? "unavailable" : githubAction === "archived" ? "archived" : null,
				)
				expect(isInspectionBlocked(storedRepository)).toBe(shouldCloseAccess || githubAction !== "transferred")
				// Distinguish a calendar fallback from a deliberate stop.
				if (!shouldCloseAccess && githubAction !== "archived") {
					const expectedAccessChange = githubAction === "transferred" ? "moved" : "removed"
					expect(storedRepository.accessChange).toBe(expectedAccessChange)
					expect(fixture.sendNotice.mock.calls[0]?.[0].notice.noticeKind).toBe(expectedAccessChange)
				}
			},
		)
	}
}

isolatedDatabaseTest("removal before transfer retries a limited read and ignores the old installation", async () => {
	// Record a pending push and lose the installation before settlement.
	const fixture = await createRepositoryAccessFixture()
	await deliverGitHubEvent("push", "")
	expect((await fixture.readStoredRepository()).latestPushAt).not.toBeNull()
	await deliverGitHubEvent("installation_repositories", "removed")
	fixture.readRepositoryById.mockRejectedValueOnce(new RepositoryReadError("failed", "rate limit"))
	await fixture.runAccessSweep()
	expect((await fixture.readStoredRepository()).pausedAt).toBeNull()
	expect(fixture.sendNotice).not.toHaveBeenCalled()

	// Retry by id and keep public history on the normal calendar.
	fixture.githubRepository.githubOwner = "new"
	fixture.githubRepository.githubName = "changed"
	await fixture.runAccessSweep()
	await deliverGitHubEvent("repository", "transferred")
	await fixture.runAccessSweep()
	expect(await fixture.readStoredRepository()).toMatchObject({
		githubOwner: "new",
		githubName: "changed",
		githubGrantId: null,
		accessChange: "moved",
		latestPushAt: null,
	})
	expect(fixture.sendNotice).toHaveBeenCalledTimes(1)
	expect(fixture.listSnapshotKeys).not.toHaveBeenCalled()

	// Ignore an old event after a new installation and accept only its new pushes.
	await reconnectRepository(fixture.ownerId, 22, "new/changed")
	await deliverGitHubEvent("repository", "transferred")
	await fixture.runAccessSweep()
	expect(await fixture.readStoredRepository()).toMatchObject({
		accessChange: null,
		githubOwner: "new",
		latestPushAt: null,
	})
	await deliverGitHubEvent("push", "", crypto.randomUUID(), 22)
	expect((await fixture.readStoredRepository()).latestPushAt).not.toBeNull()
})

isolatedDatabaseTest(
	"only the owner can find a private repository and open its recovery page after access ends",
	async () => {
		// Revoke the private grant before opening either surface.
		const fixture = await createRepositoryAccessFixture(true)
		await deliverGitHubEvent("installation", "deleted")
		await fixture.runAccessSweep()
		// Confirm the owner can still find the Topic.
		const ownerApp = toSignedInApp(topicsRoute, fixture.ownerId)
		const otherReaderApp = toSignedInApp(topicsRoute, crypto.randomUUID())
		expect(await loadTopicSectionIds(fixture.ownerId, "yours")).toContain(fixture.topicId)
		const topicListResponse = await toSignedInApp(homeRoute, fixture.ownerId).request("/home/your-topics?page=0")
		expect(topicListResponse.status).toBe(200)

		// Neither surface includes private repository fields or a report.
		const topicListText = await topicListResponse.text()
		expect(topicListText).toContain("My Inspection")
		expect(topicListText).not.toContain("secret-branch")
		// Ignore a stale home list that still includes the owner's restricted Topic.
		const topicRow = await fixture.readTopic()
		if (!topicRow) {
			throw new Error("Missing fixture Topic")
		}
		const homeCards = await loadHomeCards({
			userId: fixture.ownerId,
			homeTopicIds: [fixture.topicId],
			yourTopicRows: [topicRow],
			podcastEpisodeIds: [],
			topicPostIds: [],
		})
		expect(homeCards.homeTopics).toEqual([])
		expect(homeCards.yourTopicCards).toMatchObject([
			{ name: "My Inspection", owner: null, teamLink: null, reactionCount: 0 },
		])

		// Keep private fields and related content out of the owner's feed as well.
		const { sections } = await buildTopicFeeds(fixture.ownerId, false)
		const ownedSection = sections.find((section) => section.key === "yours")
		expect(ownedSection?.topics.find((feedTopic) => feedTopic.id === fixture.topicId)).toMatchObject({
			prompt: "",
			tags: [],
			findings: [],
			sources: [],
			attachments: [],
			latestPodcastEpisode: null,
			image: null,
		})

		// Open only the restricted recovery page.
		const topicPageResponse = await ownerApp.request(`/topics/${fixture.topicId}/page`)
		expect(topicPageResponse.status).toBe(200)
		expect(await topicPageResponse.json()).toMatchObject({
			topic: null,
			head: { title: "My Inspection" },
			topicGate: null,
			inspectionRecovery: { reason: "lost", canCheck: false },
		})
		// Hide both endpoints from another account.
		expect((await otherReaderApp.request(`/topics/${fixture.topicId}`)).status).toBe(404)
		expect((await otherReaderApp.request(`/topics/${fixture.topicId}/page`)).status).toBe(404)

		// Reconnect the private repository without a public read.
		await reconnectRepository(fixture.ownerId, 22, "new/shop", true)
		expect((await fixture.readStoredRepository()).pauseReason).toBeNull()
		expect((await fixture.readTopic())?.visibility).toBe("private")
		expect(fixture.readRepositoryById).not.toHaveBeenCalled()
	},
)

isolatedDatabaseTest(
	"Check again restores a public visibility without starting or unpausing the owner's schedule",
	async () => {
		// Turn a 404 into a private pause, including its saved visibility.
		const fixture = await createRepositoryAccessFixture()
		await db.update(topics).set({ schedulePausedAt: new Date() }).where(eq(topics.id, fixture.topicId))
		fixture.readRepositoryById.mockRejectedValueOnce(new RepositoryReadError("notFound", "missing"))
		await deliverGitHubEvent("repository", "transferred")
		await fixture.runAccessSweep()
		expect((await fixture.readStoredRepository()).visibilityBeforePause).toBe("public")

		// Measure a small fixture, with no network calls, and restore the previous visibility.
		const publicReader = {
			...createGitHubRepositoryReader(),
			readRepositoryById: fixture.readRepositoryById,
			readDefaultBranchCommit: async () => "abc1234",
			listTree: async () => [],
			readFiles: async () => new Map(),
		}
		expect(await checkInspectionRepositoryPause({ topicId: fixture.topicId, reader: publicReader })).toBeNull()
		expect((await fixture.readTopic())?.visibility).toBe("public")
		expect((await fixture.readTopic())?.schedulePausedAt).not.toBeNull()
		expect((await fixture.readStoredRepository()).scheduleResumedAt).not.toBeNull()
		expect(await readInspectionReadmeBadge(fixture.topicId)).not.toBeNull()

		// The later GitHub connection still recognizes this recovered public repository.
		await reconnectRepository(fixture.ownerId)
		expect((await fixture.readStoredRepository()).githubGrantId).not.toBeNull()
	},
)

isolatedDatabaseTest("a signed deletion takes priority over an earlier public check", async () => {
	// Change access while GitHub is answering the first check on the same grant.
	const fixture = await createRepositoryAccessFixture()
	await deliverGitHubEvent("installation_repositories", "removed")
	fixture.readRepositoryById.mockImplementationOnce(async () => {
		await deliverGitHubEvent("repository", "deleted")
		return { ...fixture.githubRepository, visibility: "private" }
	})

	// Leave cleanup to the signed deletion and keep its exact reason.
	await fixture.runAccessSweep()
	expect((await fixture.readStoredRepository()).accessChange).toBe("deleted")
	expect(fixture.sendNotice).not.toHaveBeenCalled()
	await fixture.runAccessSweep()
	expect(fixture.sendNotice).toHaveBeenCalledTimes(1)
	expect(fixture.sendNotice.mock.calls[0]?.[0].notice.noticeKind).toBe("deleted")
})

isolatedDatabaseTest("a late private read cannot undo a reconnect or publish a Security Topic", async () => {
	// Race the generation update against a slow read.
	const fixture = await createRepositoryAccessFixture(false, true)
	await deliverGitHubEvent("installation", "suspend")
	fixture.readRepositoryById.mockImplementationOnce(async () => {
		await reconnectRepository(fixture.ownerId)
		return { ...fixture.githubRepository, visibility: "private" }
	})
	// Discard the stale response without touching private state.
	await fixture.runAccessSweep()
	expect(fixture.listSnapshotKeys).not.toHaveBeenCalled()
	expect((await fixture.readStoredRepository()).pausedAt).toBeNull()

	// Refuse a corrupt saved public visibility on a Security Topic.
	await deliverGitHubEvent("repository", "privatized", crypto.randomUUID(), 22)
	await fixture.runAccessSweep()
	await db
		.update(inspectionRepositories)
		.set({ visibilityBeforePause: "public" })
		.where(eq(inspectionRepositories.topicId, fixture.topicId))
	// Check the restored visibility after reconnect.
	await reconnectRepository(fixture.ownerId)
	expect((await fixture.readTopic())?.visibility).toBe("private")
})

isolatedDatabaseTest(
	"a signed privacy event still closes a moved repository and reconnect cannot expose it before cleanup",
	async () => {
		// Complete a transfer before the installation sends its last events.
		const fixture = await createRepositoryAccessFixture()
		fixture.githubRepository.githubOwner = "new"
		await deliverGitHubEvent("repository", "transferred")
		await fixture.runAccessSweep()
		await deliverGitHubEvent("installation_repositories", "removed")
		expect(await readInspectionReadmeBadge(fixture.topicId)).not.toBeNull()

		// Keep the grant closed while a public URL is awaiting private conversion.
		await deliverGitHubEvent("repository", "privatized")
		expect(await readInspectionReadmeBadge(fixture.topicId)).toBeNull()
		await reconnectRepository(fixture.ownerId, 22, "new/shop", true)
		expect(await readInspectionReadmeBadge(fixture.topicId)).toBeNull()
		await fixture.runAccessSweep()
		expect((await fixture.readTopic())?.visibility).toBe("private")
		expect((await fixture.readStoredRepository()).pauseReason).toBe("unavailable")
	},
)

isolatedDatabaseTest("reconnect restores invite sharing after a private response", async () => {
	// Keep the saved invite visibility across repeated privacy reports.
	const fixture = await createRepositoryAccessFixture()
	await db.update(topics).set({ visibility: "invite" }).where(eq(topics.id, fixture.topicId))
	fixture.githubRepository.visibility = "private"
	await deliverGitHubEvent("installation", "suspend")
	await fixture.runAccessSweep()
	expect(await fixture.readStoredRepository()).toMatchObject({
		accessChange: "private",
		visibilityBeforePause: "invite",
	})
	expect(await readInspectionReadmeBadge(fixture.topicId)).toBeNull()

	// A verified public selection resumes after the missed slots.
	expect(await reconnectRepository(fixture.ownerId)).toMatchObject([
		{ previousTopic: { visibility: "private" }, savedTopic: { id: fixture.topicId, visibility: "invite" } },
	])
	expect((await fixture.readTopic())?.visibility).toBe("invite")
	expect((await fixture.readStoredRepository()).scheduleResumedAt).not.toBeNull()
})

isolatedDatabaseTest("an installed metadata 404 verifies a transfer using the public reader", async () => {
	// Simulate a token minted just before the repository leaves this installation.
	const fixture = await createRepositoryAccessFixture()
	spyOn(githubApp, "mintRepositoryToken").mockResolvedValue({ token: "fixture", expiresAt: Date.now() + 120000 })
	spyOn(publicFetch, "fetchPublicUrl").mockResolvedValue(new Response(null, { status: 404 }))
	const installedReader = await inspectionRepositoryReader(fixture.topicId)
	await expect(installedReader.readRepositoryById(42)).rejects.toMatchObject({ failure: "failed" })
	expect((await fixture.readStoredRepository()).accessChange).toBe("checking")

	// Preserve the existing report while the public read follows the move.
	fixture.githubRepository.githubOwner = "new"
	await fixture.runAccessSweep()
	expect((await fixture.readStoredRepository()).accessChange).toBe("moved")
	expect(fixture.listSnapshotKeys).not.toHaveBeenCalled()
})

isolatedDatabaseTest(
	"one public read serves multiple Inspections and only a push schedule needs a notice",
	async () => {
		// Run the same transfer with a calendar Topic beside a push Topic.
		const fixture = await createRepositoryAccessFixture()
		const firstRepository = await fixture.readStoredRepository()
		const secondTopicId = crypto.randomUUID()
		await db.insert(topics).values({
			id: secondTopicId,
			name: "Second",
			ownerId: fixture.ownerId,
			topicKind: "inspection",
			inspectionKind: "quality",
			visibility: "public",
		})
		// Give the second kind a non-push schedule.
		await db
			.insert(inspectionRepositories)
			.values({ ...firstRepository, topicId: secondTopicId, inspectionKind: "quality", scheduledFrequency: "monthly" })
		fixture.githubRepository.githubOwner = "new"
		await deliverGitHubEvent("repository", "transferred")
		await fixture.runAccessSweep()

		// Keep the calendar and avoid a redundant message.
		expect(fixture.readRepositoryById).toHaveBeenCalledTimes(1)
		expect(fixture.sendNotice).toHaveBeenCalledTimes(1)
		const [secondRepository] = await db
			.select()
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, secondTopicId))
		expect(secondRepository).toMatchObject({ accessChange: "moved", scheduledFrequency: "monthly", githubOwner: "new" })
	},
)

isolatedDatabaseTest("a moved repository retries a temporary mail failure with its original delivery id", async () => {
	// Fail the first send after the transfer has detached the old installation.
	const fixture = await createRepositoryAccessFixture()
	fixture.githubRepository.githubOwner = "new"
	fixture.sendNotice.mockResolvedValueOnce({
		outcome: "retryable",
		failure: { httpStatus: 503, resendError: "Mail unavailable" },
		retryAfterSeconds: null,
	})
	await deliverGitHubEvent("repository", "transferred")
	await fixture.runAccessSweep()
	expect((await fixture.readStoredRepository()).githubGrantId).toBeNull()

	// Retry only the notification and acknowledge the delivery.
	await fixture.runAccessSweep()
	await fixture.runAccessSweep()
	expect(fixture.sendNotice).toHaveBeenCalledTimes(2)
	expect(fixture.sendNotice.mock.calls[0]?.[0].deliveryId).toBe(fixture.sendNotice.mock.calls[1]?.[0].deliveryId)
	expect(fixture.readRepositoryById).toHaveBeenCalledTimes(1)
})

isolatedDatabaseTest("an existing archive pause detaches a revoked grant without a second notice", async () => {
	// Let the archive check finish before the installation event arrives.
	const fixture = await createRepositoryAccessFixture()
	await db
		.update(inspectionRepositories)
		.set({ pausedAt: new Date(), pauseReason: "archived" })
		.where(eq(inspectionRepositories.topicId, fixture.topicId))
	await deliverGitHubEvent("repository", "archived")
	await fixture.runAccessSweep()
	expect(await fixture.readStoredRepository()).toMatchObject({
		githubGrantId: null,
		pauseReason: "archived",
		accessChange: "recovered",
	})
	expect(fixture.sendNotice).not.toHaveBeenCalled()
})

for (const githubAction of ["archived", "removed"] as const) {
	isolatedDatabaseTest(
		`a failed stop after ${githubAction} retries the pinned Inspection before finishing cleanup`,
		async () => {
			// Stand in for a running workflow without starting one.
			const fixture = await createRepositoryAccessFixture()
			const inspectionId = crypto.randomUUID()
			await db.insert(inspections).values({
				id: inspectionId,
				topicId: fixture.topicId,
				billedUserId: fixture.ownerId,
				inspectionKind: "performance",
				trigger: "manual",
				repositoryVisibility: "public",
				githubOwner: "old",
			})
			const stopInspection = spyOn(stop, "stopTopicInspection")
				.mockRejectedValueOnce(new Error("Cancellation unavailable"))
				.mockResolvedValue({ status: "stopped" })

			// Retry against the same Inspection id and send only one notice.
			await deliverGitHubEvent(githubAction === "archived" ? "repository" : "installation_repositories", githubAction)
			await fixture.runAccessSweep()
			expect((await fixture.readStoredRepository()).githubGrantId).not.toBeNull()
			await fixture.runAccessSweep()
			await fixture.runAccessSweep()
			expect(stopInspection.mock.calls).toEqual([
				[fixture.topicId, inspectionId],
				[fixture.topicId, inspectionId],
			])
			expect(fixture.sendNotice).toHaveBeenCalledTimes(1)

			// A later connection can attach the archived repository without removing its archive pause.
			if (githubAction === "archived") {
				await reconnectRepository(fixture.ownerId)
				expect((await fixture.readStoredRepository()).githubGrantId).not.toBeNull()
				expect((await fixture.readStoredRepository()).pauseReason).toBe("archived")
			}
		},
	)
}

isolatedDatabaseTest("a repeated removal after a verified re-selection cannot revoke the new grant", async () => {
	// Deliver the old claim against the same installation after a reconnect.
	const fixture = await createRepositoryAccessFixture()
	const deliveryId = crypto.randomUUID()
	await deliverGitHubEvent("installation_repositories", "removed", deliveryId)
	await reconnectRepository(fixture.ownerId, 11, "old/shop")
	await deliverGitHubEvent("installation_repositories", "removed", deliveryId)
	// A distinct delivery can also carry evidence that it predates the new grant.
	await deliverGitHubEvent("installation", "suspend", crypto.randomUUID(), 11, "2020-01-01T00:00:00Z")
	await fixture.runAccessSweep()

	// Do not process the older cleanup job against the new grant.
	expect(fixture.readRepositoryById).not.toHaveBeenCalled()
	expect(fixture.sendNotice).not.toHaveBeenCalled()
	expect(isInspectionBlocked(await fixture.readStoredRepository())).toBe(false)
})

isolatedDatabaseTest("an existing pause keeps its visibility and records the confirmed reason once", async () => {
	// Pause after an earlier read could not confirm why the repository disappeared.
	const fixture = await createRepositoryAccessFixture()
	await pauseInspectionRepository({ topicId: fixture.topicId, pauseReason: "unavailable" })
	expect((await fixture.readStoredRepository()).accessChange).toBe("unavailable")

	// Confirm the repository is private after GitHub removes it from the installation.
	fixture.githubRepository.visibility = "private"
	await deliverGitHubEvent("installation_repositories", "removed")
	await fixture.runAccessSweep()
	expect(await fixture.readStoredRepository()).toMatchObject({
		accessChange: "private",
		visibilityBeforePause: "public",
	})
	expect(fixture.sendNotice).toHaveBeenCalledTimes(1)
})
