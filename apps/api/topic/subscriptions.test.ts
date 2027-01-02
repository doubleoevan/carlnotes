// subscription tests: a follow after an unfollow turns the email back on, and the Activity page's switch does not
import { afterEach, expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import { activateSubscription } from "./subscriptions"

// the topic that the follower follows, which another user owns
const FOLLOWED_TOPIC_ROW = toTableRow(topics, { id: "topic-1", ownerId: "owner-1", frequency: "daily" })

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

/**
 * Returns the subscription upsert that a follow sends, with the topic row returned for the topic's lock.
 */
async function toSubscriptionUpsert(isEmailRestored?: boolean): Promise<SentQuery | undefined> {
	const sentQueries = stubConnectionPool(({ text }) => (text.includes('from "topics"') ? [FOLLOWED_TOPIC_ROW] : []))
	await db.transaction((transaction) =>
		activateSubscription({ userId: "follower-1", topicId: "topic-1", isEmailRestored, transaction }),
	)
	return sentQueries.find(({ text }) => text.startsWith('insert into "subscriptions"'))
}

// an unfollow turned the email off, so following again turns it back on, and an active row keeps its preference
test("a follow turns an inactive subscription's email back on", async () => {
	const upsert = await toSubscriptionUpsert()
	expect(upsert?.text).toContain(
		'"is_email_enabled" = case when "subscriptions"."is_active" then "subscriptions"."is_email_enabled" else true end',
	)
})

// the Activity page's Active switch has its own Emails switch beside it
test("a reactivation that keeps the email preference leaves the email as it was", async () => {
	const upsert = await toSubscriptionUpsert(false)
	expect(upsert?.text).toContain('"is_active" = ')
	expect(upsert?.text).not.toContain('"is_email_enabled" = ')
})
