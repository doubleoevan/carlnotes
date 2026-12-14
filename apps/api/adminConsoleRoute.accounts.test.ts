// admin console route tests for the role picker's accounts: the admin gate, and the keyset pages in id order that the
// page size limits

import { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import type { AdminRolePickerPage } from "@carlnotes/contracts/admin"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toAccessRows,
	toSqliteRows,
} from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { adminRoute } from "./admin"
import { ROLE_PICKER_PAGE_SIZE } from "./adminConsoleRoute"
import { toSignedInApp } from "./testSession"

// two and a half pages of users, every tenth one an admin, ids padded so they sort the same in SQLite and here
const USER_COUNT = ROLE_PICKER_PAGE_SIZE * 2 + ROLE_PICKER_PAGE_SIZE / 2
const USER_IDS = Array.from({ length: USER_COUNT }, (_, i) => `user-${String(i).padStart(4, "0")}`)
const ADMIN_USER_IDS = USER_IDS.filter((_, i) => i % 10 === 0)

// each test writes through an in-memory Redis, and reads the users from an in-memory database
let usersDatabase: Database
beforeEach(() => {
	// the users table, with the role picker's columns and the close mark
	stubRedisClient()
	usersDatabase = new Database(":memory:")
	usersDatabase.exec(
		"create table users (id text primary key, username text, email text, role text, avatar_key text, avatar_source text, closing_at text)",
	)

	// one open account per user, with an uploaded avatar the response shows as its version alone
	const insertUser = usersDatabase.query("insert into users values (?, ?, ?, ?, ?, ?, null)")
	for (const [i, userId] of USER_IDS.entries()) {
		insertUser.run(
			userId,
			`name-${userId}`,
			`${userId}@example.com`,
			i % 10 ? "user" : "admin",
			`avatars/${userId}/v${i}.webp`,
			"upload",
		)
	}
	stubConnectionPool(toAccountsRouteRows)
})

// put the connection pool, Redis, and the database back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	usersDatabase.close()
})

// the role picker's read runs on the users database, and the gate reads admin-1's access as an admin's
function toAccountsRouteRows(sentQuery: SentQuery): unknown[][] {
	// the role picker's page of users
	if (sentQuery.text.includes('order by "users"."id"')) {
		return toSqliteRows(usersDatabase, sentQuery)
	}
	return toAccessRows(sentQuery.values)
}

// read a page of the role picker's accounts as the given user, or as a signed-out visitor for null
async function readAccounts(userId: string | null, accountsQueryString = ""): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request(`/admin/console/accounts${accountsQueryString}`)
}

// read every page by following each page's cursor, as an admin
async function readEveryAccountPage(accountsQueryString: string): Promise<AdminRolePickerPage[]> {
	const accountPages: AdminRolePickerPage[] = []
	let afterQuery = ""
	do {
		// read the page after the cursor, and the cursor of the page after it
		const accountPageResponse = await readAccounts("admin-1", `?${accountsQueryString}${afterQuery}`)
		expect(accountPageResponse.status).toBe(200)
		const accountPage = (await accountPageResponse.json()) as AdminRolePickerPage
		accountPages.push(accountPage)
		afterQuery = accountPage.userPageCursor ? `&after=${encodeURIComponent(accountPage.userPageCursor)}` : ""
	} while (afterQuery)
	return accountPages
}

test("a signed-out visitor gets 401 and a non-admin gets 403, and neither reads a user", async () => {
	// each rejection says why
	const signedOutResponse = await readAccounts(null)
	const nonAdminResponse = await readAccounts("user-1")
	expect([signedOutResponse.status, await signedOutResponse.json()]).toEqual([401, { error: "unauthorized" }])
	expect([nonAdminResponse.status, await nonAdminResponse.json()]).toEqual([403, { error: "forbidden" }])
})

test("an admin's first page holds the page size of users in id order, without the avatar's storage fields", async () => {
	const accountPageResponse = await readAccounts("admin-1")
	expect(accountPageResponse.status).toBe(200)
	const accountPage = (await accountPageResponse.json()) as AdminRolePickerPage
	expect(accountPage.users.map(({ id }) => id)).toEqual(USER_IDS.slice(0, ROLE_PICKER_PAGE_SIZE))
	expect(accountPage.userPageCursor).toBe(USER_IDS[ROLE_PICKER_PAGE_SIZE - 1] ?? null)

	// each user includes the picker's fields and the avatar version, never the avatar's key or source
	expect(accountPage.users[1]).toEqual({
		id: "user-0001",
		username: "name-user-0001",
		email: "user-0001@example.com",
		role: "user",
		avatarVersion: "v1",
	})
})

test("following the cursors returns every user once in id order, and a role returns only its users", async () => {
	// three pages of every user, the last one short and with no cursor
	const accountPages = await readEveryAccountPage("")
	expect(accountPages.map((accountPage) => accountPage.users.length)).toEqual([100, 100, 50])
	expect(accountPages.flatMap((accountPage) => accountPage.users.map(({ id }) => id))).toEqual(USER_IDS)

	// the admins on their own, and every other user on theirs
	const adminAccountPages = await readEveryAccountPage("role=admin")
	expect(adminAccountPages.flatMap((accountPage) => accountPage.users.map(({ id }) => id))).toEqual(ADMIN_USER_IDS)
	const userAccountPages = await readEveryAccountPage("role=user")
	expect(userAccountPages.flatMap((accountPage) => accountPage.users.map(({ id }) => id))).toEqual(
		USER_IDS.filter((userId) => !ADMIN_USER_IDS.includes(userId)),
	)
})

test("a search returns the users whose email or username contains it", async () => {
	const accountPageResponse = await readAccounts("admin-1", "?search=NAME-USER-012")
	const accountPage = (await accountPageResponse.json()) as AdminRolePickerPage
	expect(accountPage.users.map(({ id }) => id)).toEqual(USER_IDS.filter((userId) => userId.startsWith("user-012")))
})

test("a closing account is left out of the role picker", async () => {
	// close user-0001, then read the first page
	usersDatabase.query("update users set closing_at = '2026-12-13T00:00:00.000Z' where id = 'user-0001'").run()
	const accountPageResponse = await readAccounts("admin-1", "?search=user-000")
	const accountPage = (await accountPageResponse.json()) as AdminRolePickerPage
	expect(accountPage.users.map(({ id }) => id)).not.toContain("user-0001")
	expect(accountPage.users.map(({ id }) => id)).toContain("user-0002")
})

test("a malformed cursor or role is rejected", async () => {
	for (const malformedQueryString of ["?after=", `?after=${"u".repeat(129)}`, "?role=owner"]) {
		expect((await readAccounts("admin-1", malformedQueryString)).status).toBe(400)
	}
})
