// invites for an Inspection, on a disposable database. an admin creates one only for an Inspection that they can open
import { expect } from "bun:test"
import { db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { seedFixtureUser } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq } from "drizzle-orm"
import type { AnalyticsProperties } from "../currentUser"
import { createTopicInvite } from "./invites"
import { createUserInvite } from "./userInvites"

setUpInspectionRecoveryTests()

isolatedDatabaseTest("an admin invites to an inspection only if they can open it", async () => {
	await withInspectionFixture("security", async ({ topicId }) => {
		const adminId = await seedFixtureUser({ role: "admin" })
		const invitedUserId = await seedFixtureUser()

		// the two ways to invite somebody: an invite link and a username invite
		const invitedUsername = `user-${invitedUserId.slice(0, 12)}`
		const createInviteLink = (): ReturnType<typeof createTopicInvite> =>
			createTopicInvite(adminId, topicId, "copy-link", {} as AnalyticsProperties)
		const createUsernameInvite = (): ReturnType<typeof createUserInvite> =>
			createUserInvite(adminId, { topicId }, { username: invitedUsername })
		try {
			// the admin role alone creates no invite link and no username invite
			expect(await createInviteLink()).toBe("forbidden")
			expect(await createUsernameInvite()).toBe("forbidden")
			expect(await db.select().from(invites).where(eq(invites.topicId, topicId))).toEqual([])

			// an admin who follows the Topic creates both
			await db.update(topics).set({ visibility: "invite" }).where(eq(topics.id, topicId))
			await db.insert(subscriptions).values({ topicId, subscriberUserId: adminId })
			expect(await createInviteLink()).toMatchObject({ token: expect.any(String) })
			expect(await createUsernameInvite()).toMatchObject({ token: expect.any(String) })
			expect(await db.select().from(invites).where(eq(invites.topicId, topicId))).toHaveLength(2)
		} finally {
			// delete both users
			await db.delete(users).where(eq(users.id, adminId))
			await db.delete(users).where(eq(users.id, invitedUserId))
		}
	})
})
