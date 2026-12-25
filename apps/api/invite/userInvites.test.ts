// tests for the invite-access check that creating a user invite runs on its recipient, and for the one batch of queries
// that checks every address a topic save invites
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { checkTopicInvitees, isInviteRejected } from "./userInvites"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// the recipient's invite-access setting: nobody rejects everyone, connected admits only connected senders
test("isInviteRejected rejects by the recipient's invite-access setting", () => {
	expect(isInviteRejected("nobody", true)).toBe(true)
	expect(isInviteRejected("nobody", false)).toBe(true)
	expect(isInviteRejected("connected", false)).toBe(true)
	expect(isInviteRejected("connected", true)).toBe(false)
	expect(isInviteRejected("anyone", false)).toBe(false)
})

test("a topic save checks every invited address in one batch of queries", async () => {
	// three hundred addresses with accounts. the first is already pending on the topic and accepts invites from nobody
	const inviteEmails = Array.from({ length: 300 }, (_, i) => `reader-${i}@example.com`)
	const toUserId = (email: string): string => email.split("@")[0] ?? ""

	// the rows each query returns
	const toInviteeRows = (rejectedEmails: string[]) => (sentQuery: SentQuery) => {
		if (sentQuery.text.includes("exists")) {
			return []
		}
		// the accounts, and the one pending invite
		if (sentQuery.text.startsWith('select "id", "email", "invite_access" from "users"')) {
			return inviteEmails.map((email) => [toUserId(email), email, rejectedEmails.includes(email) ? "nobody" : "anyone"])
		}
		return sentQuery.text.startsWith('select "email", "declined_at" from "invites"') ? [[inviteEmails[0], null]] : []
	}

	// the first rejected address in the list's order is named, and the pending one does not count
	const rejectedEmails = ["reader-0@example.com", "reader-200@example.com", "reader-7@example.com"]
	const sentQueries = stubConnectionPool(toInviteeRows(rejectedEmails))
	expect(await checkTopicInvitees("sender", "topic-1", inviteEmails)).toEqual({
		status: "inviteeRejected",
		email: "reader-7@example.com",
	})
	expect(sentQueries).toHaveLength(4)
})
