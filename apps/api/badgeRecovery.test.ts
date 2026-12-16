// Opt in with a migrated, disposable localhost Postgres database. The test owns the Redis container it pauses.
import { expect, test } from "bun:test"
import { badgesResponse } from "@carlnotes/contracts/badges"
import { connectionPool } from "@carlnotes/db"
import { readBadgeVersion } from "@carlnotes/db/badgeCache"
import { restoreRedisClient } from "@carlnotes/db/redisClientStub"
import { SQL } from "bun"

const databaseUrl = Bun.env.BADGE_TEST_DATABASE_URL

async function docker(...args: string[]): Promise<string> {
	const result = Bun.spawn(["docker", ...args], { stdout: "pipe", stderr: "pipe" })
	const [output, error, exit] = await Promise.all([
		new Response(result.stdout).text(),
		new Response(result.stderr).text(),
		result.exited,
	])
	if (exit !== 0) {
		throw new Error(error)
	}
	return output.trim()
}

test.skipIf(!databaseUrl)(
	"revoking team access with Redis down hides the badge on the next poll after reconnect",
	async () => {
		// require an isolated badge test database
		if (
			!databaseUrl ||
			new URL(databaseUrl).hostname !== "127.0.0.1" ||
			!/^\/badge_test(?:_[a-z0-9]+)?$/.test(new URL(databaseUrl).pathname)
		) {
			throw new Error("Use the disposable localhost badge_test database")
		}
		// create unique test identities
		const suffix = crypto.randomUUID()
		const id = `badge-${suffix}`
		const owner = `owner-${suffix}`
		const reader = `reader-${suffix}`
		const container = `carlnotes-badge-redis-${suffix}`
		// save the original connection settings
		const sql = new SQL(databaseUrl)
		const originalQuery = connectionPool.query
		const originalRedisUrl = Bun.env.REDIS_URL
		const queries: string[] = []

		// Use the production Drizzle queries against Postgres through a local TCP connection.
		connectionPool.query = (async (config: { text: string; rowMode?: string } | string, values: string[] = []) => {
			const text = typeof config === "string" ? config : config.text
			queries.push(text)
			// run the captured query in the test database
			const query = sql.unsafe(text, values)
			const rows = typeof config !== "string" && config.rowMode === "array" ? await query.values() : await query
			return { rows, fields: [], rowCount: rows.length }
		}) as unknown as typeof connectionPool.query
		// track container state for cleanup
		let started = false
		let paused = false
		try {
			// start the isolated cache
			await docker("run", "-d", "--rm", "--name", container, "-p", "127.0.0.1::6379", "redis:7.4-alpine")
			started = true
			Bun.env.REDIS_URL = "redis://" + (await docker("port", container, "6379/tcp"))
			restoreRedisClient()
			// seed the test accounts
			await sql`INSERT INTO users(id, name, email, username, username_normalized)
			VALUES (${owner}, 'Owner', ${owner + "@example.invalid"}, ${owner}, ${owner}),
			(${reader}, 'Reader', ${reader + "@example.invalid"}, ${reader}, ${reader})`
			await sql`INSERT INTO teams(id,name) VALUES (${id}, ${id})`
			await sql`INSERT INTO team_members(team_id,user_id,role) VALUES (${id}, ${reader}, 'member')`
			await sql`INSERT INTO notes(id,team_id,name,visibility,owner_user_id,last_editor_user_id,body_edited_at)
			VALUES (${id}, ${id}, 'Private team note', 'team', ${owner}, ${owner}, now())`
			// Sign in through Better Auth so the warm query count includes the real session middleware.
			const { apiRoute } = await import("./api")
			const { auth } = await import("./auth")
			const signIn = async (userId: string): Promise<string> => {
				const password = crypto.randomUUID()
				const passwordHash = await (await auth.$context).password.hash(password)
				await sql`INSERT INTO accounts (id, user_id, account_id, provider_id, password)
					VALUES (${userId}, ${userId}, ${userId}, 'credential', ${passwordHash})`
				const login = await auth.api.signInEmail({
					body: { email: `${userId}@example.invalid`, password },
					asResponse: true,
				})
				// assemble the session cookie
				expect(login.status).toBe(200)
				return login.headers
					.getSetCookie()
					.map((header) => header.split(";", 1)[0])
					.join("; ")
			}
			// sign in the reader and define the badge poll
			let cookie = await signIn(reader)
			const poll = async () => {
				const response = await apiRoute.request("/api/badges", { headers: { cookie } })
				expect(response.status).toBe(200)
				return badgesResponse.parse(await response.json())
			}

			// During a rolling deploy, an older server still reads a plain mention array at its original key.
			const legacyMentions = `unseen-comment-mentions:${reader}`
			await docker("exec", container, "redis-cli", "SET", legacyMentions, "[]")
			expect((await poll()).notes.badges.map((badge) => badge.noteId)).toContain(id)
			expect(await docker("exec", container, "redis-cli", "GET", legacyMentions)).toBe("[]")
			queries.length = 0
			expect((await poll()).notes.badges).toHaveLength(1)
			expect(queries).toHaveLength(1)
			expect(queries[0]).toContain('"badge_versions"')

			// Keep the old Redis keys intact while Postgres commits the revocation.
			await docker("pause", container)
			paused = true
			await sql`DELETE FROM team_members WHERE team_id = ${id} AND user_id = ${reader}`
			// resume the cache after membership changes
			await docker("unpause", container)
			paused = false
			restoreRedisClient()
			expect((await poll()).notes.badges).toEqual([])
			// check the next poll’s database reads
			queries.length = 0
			expect((await poll()).notes.badges).toEqual([])
			expect(queries).toHaveLength(1)
			expect(queries[0]).toContain('"badge_versions"')
			// A pending invite also expires without a write to bump its version.
			await sql`INSERT INTO topics(id, owner_id, name) VALUES (${id}, ${owner}, 'Invitation test')`
			await sql`INSERT INTO invites(id, token, topic_id, invited_by_user_id, invited_user_id, expires_at)
				VALUES (${id}, ${suffix}, ${id}, ${owner}, ${reader}, now() + interval '1 second')`
			expect((await poll()).topicInvites.map((invite) => invite.inviteId)).toContain(id)
			await Bun.sleep(1100)
			expect((await poll()).topicInvites).toEqual([])

			// A block changes what both accounts can see.
			const ownerVersion = await readBadgeVersion(owner)
			const readerVersion = await readBadgeVersion(reader)
			await sql`INSERT INTO user_blocks(blocker_user_id, blocked_user_id) VALUES (${owner}, ${reader})`
			expect(await readBadgeVersion(owner)).not.toBe(ownerVersion)
			expect(await readBadgeVersion(reader)).not.toBe(readerVersion)

			// A real role change invalidates even a warm report count read with an older session.
			await sql`UPDATE users SET role = 'admin' WHERE id = ${owner}`
			cookie = await signIn(owner)
			expect((await poll()).reports?.openReportCount).toBe(0)
			// measure the cached poll
			queries.length = 0
			expect((await poll()).reports?.openReportCount).toBe(0)
			expect(queries).toHaveLength(1)
			expect(queries[0]).toContain('"badge_versions"')
			// change the user role and poll again
			await sql`UPDATE users SET role = 'user' WHERE id = ${owner}`
			expect((await poll()).reports).toBeUndefined()
		} finally {
			// restore the original connections
			connectionPool.query = originalQuery
			if (originalRedisUrl === undefined) {
				delete Bun.env.REDIS_URL
			} else {
				Bun.env.REDIS_URL = originalRedisUrl
			}
			// resume any paused cache
			restoreRedisClient()
			if (paused) {
				await docker("unpause", container)
			}
			// stop the test container
			if (started) {
				await docker("stop", "-t", "0", container)
			}
			// delete the temporary accounts and team
			await sql`DELETE FROM teams WHERE id = ${id}`
			await sql`DELETE FROM users WHERE id IN (${owner}, ${reader})`
			await sql.close()
		}
	},
	45_000,
)
